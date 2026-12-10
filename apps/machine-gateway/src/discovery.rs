//! Read-only Linux socket inventory. Discovery never grants exposure.
use std::{collections::BTreeSet, io, net::Ipv4Addr};

/// Return unique listening ports reachable through IPv4 loopback.
pub fn parse_tcp(input: &str) -> BTreeSet<u16> {
    input
        .lines()
        .filter_map(|line| {
            let mut fields = line.split_whitespace();
            fields.next()?;
            let (address, port) = fields.next()?.split_once(':')?;
            fields.next()?;
            if fields.next()? != "0A" || address.len() != 8 || port.len() != 4 {
                return None;
            }
            let ip = Ipv4Addr::from(u32::from_str_radix(address, 16).ok()?.to_le_bytes());
            let port = u16::from_str_radix(port, 16).ok()?;
            ((ip.is_unspecified() || ip == Ipv4Addr::LOCALHOST) && port != 0).then_some(port)
        })
        .collect()
}

/// Read the current network namespace's IPv4 socket table.
pub fn discover() -> io::Result<BTreeSet<u16>> {
    std::fs::read_to_string("/proc/net/tcp").map(|input| parse_tcp(&input))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_unique_reachable_listeners() {
        let input = "sl local_address rem_address st\n0: 0100007F:0BB8 00000000:0000 0A\n1: 00000000:0BB8 00000000:0000 0A\n2: 00000000:1435 00000000:0000 0A\n3: 0100007F:0050 00000000:0000 01\n4: 0101A8C0:0050 00000000:0000 0A\n5: invalid\n6: 0100007F:0000 00000000:0000 0A";
        assert_eq!(parse_tcp(input), BTreeSet::from([3000, 5173]));
    }

    #[test]
    fn malformed_input_is_empty() {
        assert!(parse_tcp("garbage\n0: ZZZZZZZZ:0050 0:0 0A").is_empty());
    }
}
