//! HTTP transport for authenticated, policy-approved destinations.
use axum::{
    body::Body,
    http::{HeaderMap, Request, Response, StatusCode, Uri},
};
use hyper_util::rt::TokioIo;
use std::{net::SocketAddrV4, time::Duration};
use tokio::{net::TcpStream, time::timeout};

/// Strip connection-specific headers and credentials belonging to the gateway.
fn sanitize(headers: &mut HeaderMap) {
    let nominated: Vec<String> = headers
        .get_all("connection")
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(',').map(|s| s.trim().to_owned()))
        .collect();
    for name in nominated {
        headers.remove(name.as_str());
    }
    for name in [
        "connection",
        "keep-alive",
        "proxy-authenticate",
        "proxy-authorization",
        "te",
        "trailer",
        "transfer-encoding",
        "upgrade",
        "cf-access-jwt-assertion",
        "cf-access-client-id",
        "cf-access-client-secret",
        "cf-access-authenticated-user-email",
    ] {
        headers.remove(name);
    }
}

/// Only the trusted Jardim development endpoint may exchange its host-only session.
fn jardim_cookie_policy(target: SocketAddrV4, headers: &HeaderMap) -> bool {
    target.port() == 5173
        && std::env::var("MACHINE_JARDIM_COOKIES").as_deref() == Ok("1")
        && headers.get("host").is_some_and(|v| v.as_bytes() == b"machine-5173.migos.club")
}

fn request_cookies(headers: &mut HeaderMap, allowed: bool) {
    let cookies: Vec<String> = headers.get_all("cookie").iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .map(str::trim)
        .filter(|v| v.starts_with("__Host-jardim="))
        .map(str::to_owned)
        .collect();
    headers.remove("cookie");
    if allowed && cookies.len() == 1 {
        if let Ok(value) = cookies[0].parse::<axum::http::HeaderValue>() {
            headers.insert("cookie", value);
        }
    }
}

fn response_cookies(headers: &mut HeaderMap, allowed: bool) {
    let cookies: Vec<_> = headers.get_all("set-cookie").iter().filter(|v| {
        let Ok(value) = v.to_str() else { return false };
        let mut parts = value.split(';').map(str::trim);
        if !parts.next().is_some_and(|p| p.starts_with("__Host-jardim=")) {
            return false;
        }
        let attrs: Vec<_> = parts.map(str::to_ascii_lowercase).collect();
        attrs.iter().any(|a| a == "secure")
            && attrs.iter().any(|a| a == "httponly")
            && attrs.iter().any(|a| a == "path=/")
            && !attrs.iter().any(|a| a.split('=').next().is_some_and(|n| n.trim() == "domain"))
    }).cloned().collect();
    headers.remove("set-cookie");
    if allowed && cookies.len() == 1 {
        headers.append("set-cookie", cookies[0].clone());
    }
}

/// Forward an HTTP request to a validated loopback address without buffering its body.
pub async fn forward(
    mut request: Request<Body>,
    target: SocketAddrV4,
) -> Result<Response<Body>, StatusCode> {
    if !target.ip().is_loopback() || request.method() == axum::http::Method::CONNECT {
        return Err(StatusCode::FORBIDDEN);
    }
    let websocket = request
        .headers()
        .get("upgrade")
        .is_some_and(|v| v.as_bytes().eq_ignore_ascii_case(b"websocket"));
    if request.headers().contains_key("upgrade") && !websocket {
        return Err(StatusCode::NOT_IMPLEMENTED);
    }
    let downstream = websocket.then(|| hyper::upgrade::on(&mut request));
    let path = request
        .uri()
        .path_and_query()
        .map(|p| p.as_str())
        .unwrap_or("/");
    let uri: Uri = path.parse().map_err(|_| StatusCode::BAD_REQUEST)?;
    *request.uri_mut() = uri;
    let allow_cookies = jardim_cookie_policy(target, request.headers());
    sanitize(request.headers_mut());
    if websocket {
        request.headers_mut().insert(
            "connection",
            axum::http::HeaderValue::from_static("upgrade"),
        );
        request
            .headers_mut()
            .insert("upgrade", axum::http::HeaderValue::from_static("websocket"));
    }
    // Do not leak gateway session cookies to arbitrary local applications.
    request_cookies(request.headers_mut(), allow_cookies);
    // Never trust client-supplied proxy identity or Cloudflare credentials.
    let untrusted: Vec<_> = request
        .headers()
        .keys()
        .filter(|name| {
            let name = name.as_str();
            name.starts_with("cf-")
                || name.starts_with("x-forwarded-")
                || matches!(
                    name,
                    "forwarded"
                        | "x-real-ip"
                        | "true-client-ip"
                        | "x-original-url"
                        | "x-rewrite-url"
                )
        })
        .cloned()
        .collect();
    for name in untrusted {
        request.headers_mut().remove(name);
    }
    let stream = timeout(Duration::from_secs(3), TcpStream::connect(target))
        .await
        .map_err(|_| StatusCode::GATEWAY_TIMEOUT)?
        .map_err(|_| StatusCode::BAD_GATEWAY)?;
    let (mut sender, connection) = hyper::client::conn::http1::handshake(TokioIo::new(stream))
        .await
        .map_err(|_| StatusCode::BAD_GATEWAY)?;
    tokio::spawn(async move {
        let _ = connection.with_upgrades().await;
    });
    let mut response = timeout(Duration::from_secs(30), sender.send_request(request))
        .await
        .map_err(|_| StatusCode::GATEWAY_TIMEOUT)?
        .map_err(|_| StatusCode::BAD_GATEWAY)?;
    if response.status() == StatusCode::SWITCHING_PROTOCOLS {
        let downstream = downstream.ok_or(StatusCode::BAD_GATEWAY)?;
        if !response
            .headers()
            .get("upgrade")
            .is_some_and(|v| v.as_bytes().eq_ignore_ascii_case(b"websocket"))
        {
            return Err(StatusCode::BAD_GATEWAY);
        }
        let upstream = hyper::upgrade::on(&mut response);
        sanitize(response.headers_mut());
        response.headers_mut().remove("set-cookie");
        response.headers_mut().insert(
            "connection",
            axum::http::HeaderValue::from_static("upgrade"),
        );
        response
            .headers_mut()
            .insert("upgrade", axum::http::HeaderValue::from_static("websocket"));
        tokio::spawn(async move {
            if let Ok(Ok((a, b))) = timeout(Duration::from_secs(10), async {
                tokio::try_join!(downstream, upstream)
            })
            .await
            {
                let _ =
                    tokio::io::copy_bidirectional(&mut TokioIo::new(a), &mut TokioIo::new(b)).await;
            }
        });
        return Ok(response.map(Body::new));
    }
    sanitize(response.headers_mut());
    response_cookies(response.headers_mut(), allow_cookies);
    response.headers_mut().insert(
        "cache-control",
        axum::http::HeaderValue::from_static("no-store"),
    );
    Ok(response.map(Body::new))
}

#[cfg(test)]
mod cookie_tests {
    use super::*;

    #[test]
    fn only_jardim_session_is_forwarded() {
        let mut headers = HeaderMap::new();
        headers.insert("cookie", "CF_Authorization=secret; __Host-jardim=token; other=x".parse().unwrap());
        request_cookies(&mut headers, true);
        assert_eq!(headers["cookie"], "__Host-jardim=token");
        request_cookies(&mut headers, false);
        assert!(!headers.contains_key("cookie"));
    }

    #[test]
    fn only_secure_host_cookie_is_returned() {
        let mut headers = HeaderMap::new();
        headers.append("set-cookie", "__Host-jardim=token; Path=/; Secure; HttpOnly; SameSite=Lax".parse().unwrap());
        headers.append("set-cookie", "__Host-jardim=bad; Path=/; Secure; HttpOnly; Domain=migos.club".parse().unwrap());
        headers.append("set-cookie", "CF_Authorization=bad; Path=/; Secure; HttpOnly".parse().unwrap());
        response_cookies(&mut headers, true);
        assert_eq!(headers.get_all("set-cookie").iter().count(), 1);
        assert!(headers["set-cookie"].to_str().unwrap().starts_with("__Host-jardim=token;"));
        response_cookies(&mut headers, false);
        assert!(!headers.contains_key("set-cookie"));
    }
}
