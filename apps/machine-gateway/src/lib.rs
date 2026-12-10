//! Strict hostname parsing and destination policy for Machine Gateway.
pub mod auth;
pub mod discovery;
pub mod inventory;
pub mod proxy;

use std::net::{Ipv4Addr, SocketAddrV4};

/// Reject malformed hostnames, reserved ports and recursive proxy targets.
pub fn destination(host: &str, denied: &[u16]) -> Option<SocketAddrV4> {
    let port = host.strip_prefix("machine-")?.strip_suffix(".migos.club")?;
    if port.is_empty() || port.len() > 5 || !port.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let number = port.parse::<u16>().ok()?;
    if number == 0
        || port != number.to_string()
        || denied.contains(&number)
        || matches!(
            number,
            22 | 2375 | 2376 | 3306 | 5432 | 6379 | 19000 | 27017
        )
    {
        return None;
    }
    Some(SocketAddrV4::new(Ipv4Addr::LOCALHOST, number))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_canonical_ports() {
        for port in [80, 443, 3000, 5173, 8099, 65535] {
            assert_eq!(
                destination(&format!("machine-{port}.migos.club"), &[]),
                Some(SocketAddrV4::new(Ipv4Addr::LOCALHOST, port))
            );
        }
    }

    #[test]
    fn rejects_invalid_and_sensitive_targets() {
        for host in [
            "machine-0.migos.club",
            "machine-65536.migos.club",
            "machine-03000.migos.club",
            "machine-+80.migos.club",
            "machine-19000.migos.club",
            "machine-2375.migos.club",
            "machine-5432.migos.club",
            "machine-80.migos.club.evil",
            "other.migos.club",
            "machine-80.migos.club:443",
        ] {
            assert!(destination(host, &[]).is_none(), "{host}");
        }
        assert!(destination("machine-8099.migos.club", &[8099]).is_none());
    }
}
