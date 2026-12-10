//! Verify the upgrade bridge using real TCP connections.
use axum::{
    Router,
    body::Body,
    http::{Request, Response, StatusCode},
};
use hyper_util::rt::TokioIo;
use orb_machine_gateway::proxy::forward;
use std::net::SocketAddr;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    time::{Duration, timeout},
};

#[tokio::test]
async fn bridges_upgrade_bytes_in_both_directions() {
    timeout(Duration::from_secs(5), async {
        let upstream = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let SocketAddr::V4(target) = upstream.local_addr().unwrap() else { panic!("IPv4 required") };
        let upstream_task = tokio::spawn(async move {
            let (stream, _) = upstream.accept().await.unwrap();
            let service = hyper::service::service_fn(|mut request: Request<hyper::body::Incoming>| async move {
                let upgrade = hyper::upgrade::on(&mut request);
                tokio::spawn(async move {
                    let mut io = TokioIo::new(upgrade.await.unwrap());
                    let mut bytes = [0; 4];
                    io.read_exact(&mut bytes).await.unwrap();
                    assert_eq!(&bytes, b"ping");
                    io.write_all(b"pong").await.unwrap();
                });
                Ok::<_, std::convert::Infallible>(Response::builder()
                    .status(StatusCode::SWITCHING_PROTOCOLS)
                    .header("connection", "upgrade").header("upgrade", "websocket")
                    .header("sec-websocket-accept", "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=")
                    .body(Body::empty()).unwrap())
            });
            hyper::server::conn::http1::Builder::new().serve_connection(TokioIo::new(stream), service)
                .with_upgrades().await.unwrap();
        });
        let gateway = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = gateway.local_addr().unwrap();
        let app = Router::new().fallback(move |request: Request<Body>| async move { forward(request, target).await });
        let gateway_task = tokio::spawn(async move { axum::serve(gateway, app).await.unwrap() });
        let mut client = TcpStream::connect(address).await.unwrap();
        client.write_all(b"GET / HTTP/1.1\r\nHost: machine-3000.migos.club\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n").await.unwrap();
        let mut headers = Vec::new();
        while !headers.ends_with(b"\r\n\r\n") {
            headers.push(client.read_u8().await.unwrap());
            assert!(headers.len() < 8192);
        }
        assert!(String::from_utf8_lossy(&headers).starts_with("HTTP/1.1 101"));
        client.write_all(b"ping").await.unwrap();
        let mut bytes = [0; 4];
        client.read_exact(&mut bytes).await.unwrap();
        assert_eq!(&bytes, b"pong");
        gateway_task.abort();
        upstream_task.abort();
    }).await.expect("upgrade timed out");
}
