//! HTTP transport for authenticated, policy-approved destinations.
use axum::{body::Body, http::{Request, Response, StatusCode, Uri, HeaderMap}};
use hyper_util::rt::TokioIo;
use std::{net::SocketAddrV4, time::Duration};
use tokio::{net::TcpStream, time::timeout};

/// Strip connection-specific headers and credentials belonging to the gateway.
fn sanitize(headers: &mut HeaderMap) {
    let nominated: Vec<String> = headers.get_all("connection").iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(',').map(|s| s.trim().to_owned()))
        .collect();
    for name in nominated {
        headers.remove(name.as_str());
    }
    for name in ["connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
        "te", "trailer", "transfer-encoding", "upgrade", "cf-access-jwt-assertion",
        "cf-access-client-id", "cf-access-client-secret", "cf-access-authenticated-user-email"] {
        headers.remove(name);
    }
}

/// Forward an HTTP request to a validated loopback address without buffering its body.
pub async fn forward(mut request: Request<Body>, target: SocketAddrV4)
    -> Result<Response<Body>, StatusCode> {
    if !target.ip().is_loopback() || request.method() == axum::http::Method::CONNECT {
        return Err(StatusCode::FORBIDDEN);
    }
    if request.headers().contains_key("upgrade") {
        return Err(StatusCode::NOT_IMPLEMENTED);
    }
    let path = request.uri().path_and_query().map(|p| p.as_str()).unwrap_or("/");
    let uri: Uri = path.parse().map_err(|_| StatusCode::BAD_REQUEST)?;
    *request.uri_mut() = uri;
    sanitize(request.headers_mut());
    // Do not leak gateway session cookies to arbitrary local applications.
    request.headers_mut().remove("cookie");
    let stream = timeout(Duration::from_secs(3), TcpStream::connect(target)).await
        .map_err(|_| StatusCode::GATEWAY_TIMEOUT)?
        .map_err(|_| StatusCode::BAD_GATEWAY)?;
    let (mut sender, connection) = hyper::client::conn::http1::handshake(TokioIo::new(stream))
        .await.map_err(|_| StatusCode::BAD_GATEWAY)?;
    tokio::spawn(async move { let _ = connection.await; });
    let mut response = timeout(Duration::from_secs(30), sender.send_request(request)).await
        .map_err(|_| StatusCode::GATEWAY_TIMEOUT)?
        .map_err(|_| StatusCode::BAD_GATEWAY)?;
    sanitize(response.headers_mut());
    response.headers_mut().remove("set-cookie");
    response.headers_mut().insert("cache-control", axum::http::HeaderValue::from_static("no-store"));
    Ok(response.map(Body::new))
}
