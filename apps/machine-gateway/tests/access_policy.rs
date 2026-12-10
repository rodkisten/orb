//! Verify fail-closed authentication without external network access.
use orb_machine_gateway::auth::Access;

#[test]
fn rejects_invalid_configuration() {
    for team in ["", "evil.example", "https://evil", "team/path", "TEAM"] {
        assert!(Access::new(team, "audience".into()).is_none());
    }
    assert!(Access::new("example", String::new()).is_none());
}

#[tokio::test]
async fn rejects_malformed_unsigned_and_oversized_tokens() {
    let access = Access::new("example", "audience".into()).unwrap();
    for token in [
        "",
        "not-a-token",
        "eyJhbGciOiJub25lIn0.eyJzdWIiOiJ1c2VyIn0.",
        "eyJhbGciOiJIUzI1NiIsImtpZCI6InRlc3QifQ.e30.c2ln",
        "eyJhbGciOiJSUzI1NiJ9.e30.c2ln",
    ] {
        assert!(!access.verify(token).await);
    }
    assert!(!access.verify(&"x".repeat(16385)).await);
}
