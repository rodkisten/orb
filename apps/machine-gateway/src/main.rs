//! Loopback-only bootstrap. Forwarding remains disabled until authentication is installed.
use axum::{Router, http::StatusCode, routing::get};
use tokio::net::TcpListener;

/// Start the gateway without exposing any upstream services.
#[tokio::main]
async fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:19000").await?;
    let app = Router::new()
        .route("/health", get(|| async { (StatusCode::OK, "bootstrap") }))
        .fallback(|| async { StatusCode::SERVICE_UNAVAILABLE });
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown())
        .await
}

/// Allow the service to drain on SIGINT or SIGTERM.
async fn shutdown() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        if let Ok(mut terminate) = signal(SignalKind::terminate()) {
            tokio::select! {
                _ = tokio::signal::ctrl_c() => {},
                _ = terminate.recv() => {},
            }
            return;
        }
    }
    let _ = tokio::signal::ctrl_c().await;
}
