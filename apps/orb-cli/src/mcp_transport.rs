//! Bounded MCP JSON-RPC transport for native Orb commands.

use serde_json::{json, Value};
use std::{
    io::{self, Read, Write},
    process::{Command, Stdio},
};

const MAX_RESPONSE: u64 = 16 * 1024 * 1024;

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

fn config_value(value: &str) -> io::Result<String> {
    if value.chars().any(char::is_control) {
        return Err(invalid("invalid MCP configuration"));
    }

    Ok(value.replace('\\', "\\\\").replace('"', "\\\""))
}

fn configuration() -> io::Result<String> {
    let url = std::env::var("ORB_MCP_URL").map_err(|_| invalid("ORB_MCP_URL is required"))?;

    let token = std::env::var("ORB_MCP_TOKEN").map_err(|_| invalid("ORB_MCP_TOKEN is required"))?;

    if !url.starts_with("https://") || token.is_empty() {
        return Err(invalid("HTTPS MCP endpoint and token required"));
    }

    Ok(format!(
        "url = \"{}\"\nheader = \"Authorization: Bearer {}\"\n",
        config_value(&url)?,
        config_value(&token)?,
    ))
}

pub fn request_body(tool: &str, arguments: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {
            "name": tool,
            "arguments": arguments,
        },
    })
}

pub fn decode_response(bytes: &[u8]) -> io::Result<Value> {
    let response: Value = serde_json::from_slice(bytes).map_err(|_| invalid("invalid MCP JSON"))?;

    if response["jsonrpc"] != "2.0" || response["id"] != 1 {
        return Err(invalid("MCP response identity mismatch"));
    }

    if response.get("error").is_some() {
        return Err(invalid("MCP JSON-RPC request failed"));
    }

    let result = response
        .get("result")
        .ok_or_else(|| invalid("missing MCP result"))?;

    if result["isError"] == true {
        return Err(invalid("MCP tool reported an error"));
    }

    if let Some(value) = result.get("structuredContent") {
        return Ok(value.clone());
    }

    let text = result["content"]
        .as_array()
        .and_then(|items| items.iter().find(|item| item["type"] == "text"))
        .and_then(|item| item["text"].as_str())
        .ok_or_else(|| invalid("missing MCP tool payload"))?;

    serde_json::from_str(text).map_err(|_| invalid("invalid MCP tool payload"))
}

pub fn call(tool: &str, arguments: Value) -> io::Result<Value> {
    let config = configuration()?;
    let body = request_body(tool, arguments).to_string();

    // Credentials and request data are supplied through stdin,
    // not through process arguments or temporary files.
    let config = format!("{config}data = \"{}\"\n", config_value(&body)?,);

    let mut child = Command::new("curl")
        .args([
            "-q",
            "--silent",
            "--fail",
            "--proto",
            "=https",
            "--connect-timeout",
            "8",
            "--max-time",
            "30",
            "--max-filesize",
            "16777216",
            "--request",
            "POST",
            "--header",
            "Content-Type: application/json",
            "--header",
            "Accept: application/json, text/event-stream",
            "--header",
            "MCP-Protocol-Version: 2025-06-18",
            "--config",
            "-",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;

    let output = (|| -> io::Result<Vec<u8>> {
        child
            .stdin
            .take()
            .ok_or_else(|| invalid("missing transport input"))?
            .write_all(config.as_bytes())?;

        let mut bytes = Vec::new();

        child
            .stdout
            .take()
            .ok_or_else(|| invalid("missing transport output"))?
            .take(MAX_RESPONSE + 1)
            .read_to_end(&mut bytes)?;

        if bytes.len() as u64 > MAX_RESPONSE {
            return Err(invalid("MCP response exceeds size limit"));
        }

        Ok(bytes)
    })();

    if output.is_err() {
        let _ = child.kill();
    }

    let status = child.wait()?;
    let bytes = output?;

    if !status.success() {
        return Err(io::Error::other(
            "MCP transport failed; outcome may be unknown; do not blindly retry",
        ));
    }

    decode_response(&bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn request_uses_mcp_tool_call() {
        let request = request_body("runner_exec", json!({"operationId": "exec-001"}));

        assert_eq!(request["method"], "tools/call");
        assert_eq!(request["params"]["name"], "runner_exec");
        assert_eq!(request["params"]["arguments"]["operationId"], "exec-001",);
    }

    #[test]
    fn decodes_text_payload() {
        let value = decode_response(
            br#"{
            "jsonrpc":"2.0",
            "id":1,
            "result":{
                "content":[{"type":"text","text":"{\"accepted\":true}"}]
            }
        }"#,
        )
        .unwrap();

        assert_eq!(value["accepted"], true);
    }

    #[test]
    fn decodes_structured_payload() {
        let value = decode_response(
            br#"{
            "jsonrpc":"2.0",
            "id":1,
            "result":{"structuredContent":{"state":"running"}}
        }"#,
        )
        .unwrap();

        assert_eq!(value["state"], "running");
    }

    #[test]
    fn rejects_wrong_response_identity() {
        assert!(decode_response(br#"{"jsonrpc":"2.0","id":2,"result":{}}"#).is_err());
    }

    #[test]
    fn rejects_tool_errors() {
        assert!(decode_response(
            br#"{
            "jsonrpc":"2.0",
            "id":1,
            "result":{"isError":true}
        }"#
        )
        .is_err());
    }

    #[test]
    fn rejects_rpc_errors() {
        assert!(decode_response(
            br#"{
            "jsonrpc":"2.0",
            "id":1,
            "error":{"code":-32603}
        }"#
        )
        .is_err());
    }

    #[test]
    fn rejects_configuration_injection() {
        assert!(config_value("token\nurl = other").is_err());
        assert!(config_value("token\r").is_err());
    }

    #[test]
    fn escapes_configuration_values() {
        assert_eq!(config_value("a\"b\\c").unwrap(), "a\\\"b\\\\c",);
    }
}
