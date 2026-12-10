//! Exposure inventory. Listening sockets never imply authorization.
use crate::destination;
use serde::Serialize;
use std::collections::BTreeSet;

/// A snapshot of a local port and its independent exposure policy.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Service {
    pub port: u16,
    pub listening: bool,
    pub approved: bool,
    pub blocked: bool,
}

/// Combine observed and explicitly approved ports without probing services.
pub fn inventory(
    listening: &BTreeSet<u16>,
    allowed: &BTreeSet<u16>,
    denied: &[u16],
) -> Vec<Service> {
    listening
        .union(allowed)
        .map(|&port| {
            let blocked = destination(&format!("machine-{port}.migos.club"), denied).is_none();
            Service {
                port,
                listening: listening.contains(&port),
                approved: !blocked && allowed.contains(&port),
                blocked,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovery_does_not_grant_access() {
        let rows = inventory(
            &BTreeSet::from([3000, 5432, 8099]),
            &BTreeSet::from([5173, 5432, 8099]),
            &[8099],
        );
        assert_eq!(
            rows.iter()
                .map(|s| (s.port, s.listening, s.approved, s.blocked))
                .collect::<Vec<_>>(),
            vec![
                (3000, true, false, false),
                (5173, false, true, false),
                (5432, true, false, true),
                (8099, true, false, true)
            ]
        );
    }
}
