//! Exercise the actual gateway binary without external authentication services.
use std::{
    process::{Child, Command},
    time::Duration,
};

struct Process(Child);

impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[tokio::test]
async fn gateway_rejects_unauthorized_requests() {
    let mut process = Process(
        Command::new(env!("CARGO_BIN_EXE_orb-machine-gateway"))
            .env("MACHINE_ACCESS_TEAM", "example")
            .env("MACHINE_ACCESS_AUDIENCE", "test-gateway")
            .env("MACHINE_ADMIN_ACCESS_AUDIENCE", "test-admin")
            .env("MACHINE_ALLOWED_PORTS", "3000,5173")
            .spawn()
            .unwrap(),
    );
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(2))
        .build()
        .unwrap();
    let url = "http://127.0.0.1:19000/health";
    let mut ready = false;
    for _ in 0..50 {
        assert!(process.0.try_wait().unwrap().is_none(), "gateway exited");
        if client
            .get(url)
            .header("host", "machine-admin.migos.club")
            .send()
            .await
            .is_ok()
        {
            ready = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(ready, "gateway did not start");
    for (host, status) in [
        ("machine-admin.migos.club", 401),
        ("machine-3000.migos.club", 401),
        ("machine-5432.migos.club", 404),
        ("machine-8080.migos.club", 403),
        ("invalid.migos.club", 404),
    ] {
        let response = client.get(url).header("host", host).send().await.unwrap();
        assert_eq!(response.status().as_u16(), status, "{host}");
    }
}
