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
    request.headers_mut().remove("cookie");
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
    response.headers_mut().remove("set-cookie");
    response.headers_mut().insert(
        "cache-control",
        axum::http::HeaderValue::from_static("no-store"),
    );
    Ok(response.map(Body::new))
}
