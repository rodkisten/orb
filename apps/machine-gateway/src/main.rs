//! Loopback-only bootstrap. Forwarding requires a verified Access token and an explicitly allowed port.
use axum::{
    Json, Router,
    body::Body,
    extract::State,
    http::{Request, Response, StatusCode},
};
use orb_machine_gateway::{auth::Access, destination, discovery, inventory, proxy};
use std::{collections::BTreeSet, sync::Arc};

struct Gateway {
    access: Access,
    admin_access: Access,
    allowed: Vec<u16>,
    listen_port: u16,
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
    if host == "machine-admin.migos.club" {
        return admin(&state, request).await;
    }
    let target = destination(host, &[state.listen_port]).ok_or(StatusCode::NOT_FOUND)?;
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
/// Administrative reads require a separate Access application audience.
async fn admin(state: &Gateway, request: Request<Body>) -> Result<Response<Body>, StatusCode> {
    use axum::response::IntoResponse;
    let token = request
        .headers()
        .get("cf-access-jwt-assertion")
        .and_then(|v| v.to_str().ok())
        .ok_or(StatusCode::UNAUTHORIZED)?;
    if !state.admin_access.verify(token).await {
        return Err(StatusCode::UNAUTHORIZED);
    }
    if request.method() != axum::http::Method::GET {
        return Err(StatusCode::METHOD_NOT_ALLOWED);
    }
    let mut response = match request.uri().path() {
        "/health" => (StatusCode::OK, "ok").into_response(),
        "/v1/services" => {
            let listening = tokio::task::spawn_blocking(discovery::discover)
                .await
                .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
                .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
            let allowed = state.allowed.iter().copied().collect::<BTreeSet<_>>();
            Json(inventory::inventory(
                &listening,
                &allowed,
                &[state.listen_port],
            ))
            .into_response()
        }
        _ => return Err(StatusCode::NOT_FOUND),
    };
    response.headers_mut().insert(
        "cache-control",
        axum::http::HeaderValue::from_static("no-store"),
    );
    Ok(response)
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
    let admin_audience = std::env::var("MACHINE_ADMIN_ACCESS_AUDIENCE").map_err(|_| invalid())?;
    if audience == admin_audience {
        return Err(invalid());
    }
    let access = Access::new(&team, audience).ok_or_else(invalid)?;
    let admin_access = Access::new(&team, admin_audience).ok_or_else(invalid)?;
    let allowed = std::env::var("MACHINE_ALLOWED_PORTS").unwrap_or_default();
    let allowed = allowed
        .split(',')
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.trim().parse::<u16>())
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| invalid())?;
    let port = std::env::var("MACHINE_LISTEN_PORT")
        .unwrap_or_else(|_| "19000".into())
        .parse::<u16>()
        .map_err(|_| invalid())?;
    let listener = TcpListener::bind(("127.0.0.1", port)).await?;
    let listen_port = listener.local_addr()?.port();
    println!("LISTEN_PORT={listen_port}");
    let state = Arc::new(Gateway {
        access,
        admin_access,
        allowed,
        listen_port,
    });
    let app = Router::new().fallback(dispatch).with_state(state);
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
