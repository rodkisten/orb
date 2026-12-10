//! Exercise the transport against a real ephemeral loopback server.
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode},
    routing::any,
};
use orb_machine_gateway::proxy::forward;
use std::net::SocketAddr;
use tokio::net::TcpListener;

#[tokio::test]
async fn forwards_path_body_and_strips_access_credentials() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let SocketAddr::V4(target) = listener.local_addr().unwrap() else {
        panic!("expected IPv4")
    };
    let app = Router::new().fallback(any(|request: Request<Body>| async move {
        assert_eq!(
            request.uri().path_and_query().unwrap().as_str(),
            "/demo?q=1"
        );
        assert!(!request.headers().contains_key("cf-access-jwt-assertion"));
        assert!(!request.headers().contains_key("cookie"));
        assert!(!request.headers().contains_key("cf-connecting-ip"));
        assert!(!request.headers().contains_key("cf-access-client-secret"));
        assert!(!request.headers().contains_key("x-forwarded-for"));
        assert!(!request.headers().contains_key("x-forwarded-host"));
        assert!(!request.headers().contains_key("x-forwarded-proto"));
        assert!(!request.headers().contains_key("forwarded"));
        assert!(!request.headers().contains_key("x-real-ip"));
        assert!(!request.headers().contains_key("true-client-ip"));
        assert!(!request.headers().contains_key("x-original-url"));
        assert!(!request.headers().contains_key("x-rewrite-url"));
        let body = to_bytes(request.into_body(), 1024).await.unwrap();
        ([("set-cookie", "secret=value")], body)
    }));
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let request = Request::builder()
        .method("POST")
        .uri("/demo?q=1")
        .header("host", "machine-3000.migos.club")
        .header("cf-access-jwt-assertion", "secret")
        .header("cookie", "CF_Authorization=secret")
        .header("cf-connecting-ip", "untrusted")
        .header("cf-access-client-secret", "untrusted")
        .header("x-forwarded-for", "untrusted")
        .header("x-forwarded-host", "untrusted")
        .header("x-forwarded-proto", "untrusted")
        .header("forwarded", "untrusted")
        .header("x-real-ip", "untrusted")
        .header("true-client-ip", "untrusted")
        .header("x-original-url", "untrusted")
        .header("x-rewrite-url", "untrusted")
        .body(Body::from("payload"))
        .unwrap();
    let response = forward(request, target).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert!(!response.headers().contains_key("set-cookie"));
    assert_eq!(response.headers()["cache-control"], "no-store");
    assert_eq!(
        to_bytes(response.into_body(), 1024).await.unwrap().as_ref(),
        b"payload"
    );
    server.abort();
}

#[tokio::test]
async fn rejects_non_loopback_before_connecting() {
    let request = Request::new(Body::empty());
    let result = forward(request, "192.0.2.1:80".parse().unwrap()).await;
    assert_eq!(result.unwrap_err(), StatusCode::FORBIDDEN);
}
