//! Loopback-only bootstrap. Forwarding requires a verified Access token and an explicitly allowed port.
use axum::{
    Router,
    body::Body,
    extract::State,
    http::{Request, Response, StatusCode},
    routing::get,
};
use orb_machine_gateway::{auth::Access, destination, proxy};
use std::sync::Arc;

struct Gateway {
    access: Access,
    allowed: Vec<u16>,
}

async fn dispatch(
    State(state): State<Arc<Gateway>>,
    request: Request<Body>,
) -> Result<Response<Body>, StatusCode> {
    let host = request
        .headers()
        .get("host")
        .and_then(|v| v.to_str().ok())
        .ok_or(StatusCode::BAD_REQUEST)?;
    let target = destination(host, &[]).ok_or(StatusCode::NOT_FOUND)?;
    if !state.allowed.contains(&target.port()) {
        return Err(StatusCode::FORBIDDEN);
    }
    let token = request
        .headers()
        .get("cf-access-jwt-assertion")
        .and_then(|v| v.to_str().ok())
        .ok_or(StatusCode::UNAUTHORIZED)?;
    if !state.access.verify(token).await {
        return Err(StatusCode::UNAUTHORIZED);
    }
    proxy::forward(request, target).await
}
use tokio::net::TcpListener;

/// Start the authenticated loopback gateway.
#[tokio::main]
async fn main() -> std::io::Result<()> {
    let invalid = || {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "Invalid or missing gateway configuration",
        )
    };
    let team = std::env::var("MACHINE_ACCESS_TEAM").map_err(|_| invalid())?;
    let audience = std::env::var("MACHINE_ACCESS_AUDIENCE").map_err(|_| invalid())?;
    let access = Access::new(&team, audience).ok_or_else(invalid)?;
    let allowed = std::env::var("MACHINE_ALLOWED_PORTS").unwrap_or_default();
    let allowed = allowed
        .split(',')
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.trim().parse::<u16>())
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| invalid())?;
    let state = Arc::new(Gateway { access, allowed });
    let listener = TcpListener::bind("127.0.0.1:19000").await?;
    let app = Router::new()
        .route("/health", get(|| async { (StatusCode::OK, "bootstrap") }))
        .fallback(dispatch)
        .with_state(state);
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
