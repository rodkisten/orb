//! Versioned Orb operation responses.
//!
//! Transport success is not equivalent to operation success.
//! Never retry an ambiguous mutation without reconciliation.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs::File,
    io::{self, Read},
    path::PathBuf,
    process::ExitCode,
};

const MAX_RESPONSE_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Queued,
    Running,
    Succeeded,
    Failed,
    Blocked,
    Paused,
    Cancelled,
    Partial,
}

impl Status {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Queued => "queued",
            Self::Running => "running",
            Self::Succeeded => "succeeded",
            Self::Failed => "failed",
            Self::Blocked => "blocked",
            Self::Paused => "paused",
            Self::Cancelled => "cancelled",
            Self::Partial => "partial",
        }
    }

    pub fn is_terminal(self) -> bool {
        matches!(self, Self::Succeeded | Self::Failed | Self::Cancelled)
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProtocolError {
    pub code: String,
    pub message: String,
    pub retryable: bool,
    pub outcome_confirmed: bool,
    pub details: Value,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrbResult {
    pub version: u32,
    pub operation_id: String,
    pub trace_id: String,
    pub status: Status,
    pub duration_ms: f64,
    pub exit_code: Option<i32>,
    pub data: Value,
    pub error: Option<ProtocolError>,
    pub diagnostics: Vec<Value>,
    pub artifacts: Vec<Value>,
    pub evidence: Vec<Value>,
    pub next_actions: Vec<Value>,
    pub retryable: bool,
    pub resume_required: bool,
    pub next_cursor: Option<String>,
}

fn invalid(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

fn valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.' | b':'))
}

fn safe_line(value: &str) -> String {
    value
        .chars()
        .filter(|c| !c.is_control())
        .take(256)
        .collect()
}

impl OrbResult {
    pub fn parse(input: &[u8]) -> io::Result<Self> {
        let value: Value =
            serde_json::from_slice(input).map_err(|_| invalid("invalid Orb response JSON"))?;

        let envelope = value
            .get("protocol")
            .filter(|v| v.is_object())
            .unwrap_or(&value);

        // Nullable fields must still be present on the wire.
        for field in [
            "version",
            "operationId",
            "traceId",
            "status",
            "durationMs",
            "exitCode",
            "data",
            "error",
            "diagnostics",
            "artifacts",
            "evidence",
            "nextActions",
            "retryable",
            "resumeRequired",
            "nextCursor",
        ] {
            if envelope.get(field).is_none() {
                return Err(invalid("missing Orb protocol field"));
            }
        }

        let result: Self = serde_json::from_value(envelope.clone())
            .map_err(|_| invalid("invalid Orb response schema"))?;

        result.validate()?;
        Ok(result)
    }

    pub fn validate(&self) -> io::Result<()> {
        if self.version != 1 {
            return Err(invalid("unsupported Orb protocol version"));
        }

        if !valid_id(&self.operation_id) || !valid_id(&self.trace_id) {
            return Err(invalid("invalid operation identity"));
        }

        if !self.duration_ms.is_finite() || self.duration_ms < 0.0 {
            return Err(invalid("invalid operation duration"));
        }

        if !self.status.is_terminal() && !self.resume_required {
            return Err(invalid("active operation requires continuation"));
        }

        if self.status == Status::Succeeded
            && (self.evidence.is_empty()
                || self.exit_code.is_some_and(|code| code != 0)
                || self.error.is_some()
                || self.resume_required
                || self.retryable)
        {
            return Err(invalid("contradictory success response"));
        }

        if matches!(self.status, Status::Failed | Status::Cancelled) && self.error.is_none() {
            return Err(invalid("terminal failure requires typed error"));
        }

        if let Some(error) = &self.error {
            if self.retryable != error.retryable {
                return Err(invalid("inconsistent retry policy"));
            }

            if !error.outcome_confirmed && (!self.resume_required || self.retryable) {
                return Err(invalid("ambiguous outcome requires reconciliation"));
            }

            if !matches!(
                error.code.as_str(),
                "INVALID_INPUT"
                    | "UNAUTHORIZED"
                    | "FORBIDDEN"
                    | "UNSUPPORTED_CAPABILITY"
                    | "STALE_HEAD"
                    | "CONCURRENT_MUTATION"
                    | "DIRTY_WORKTREE"
                    | "WORKTREE_LIMIT"
                    | "LOCK_CONTENTION"
                    | "TIMEOUT"
                    | "CANCELLED"
                    | "PROCESS_FAILURE"
                    | "DEPENDENCY_FAILURE"
                    | "VALIDATION_FAILURE"
                    | "SERVICE_UNAVAILABLE"
                    | "AMBIGUOUS_OUTCOME"
                    | "RECOVERY_REQUIRED"
                    | "IDEMPOTENCY_CONFLICT"
                    | "INTERNAL_FAILURE"
            ) {
                return Err(invalid("unknown protocol error code"));
            }
        } else if self.retryable {
            return Err(invalid("retryable response requires typed error"));
        }

        Ok(())
    }

    pub fn process_exit_code(&self) -> u8 {
        // Continuation is not success, even if HTTP returned 200.
        if self.resume_required {
            return 75;
        }

        match self.status {
            Status::Succeeded => 0,
            Status::Cancelled => 130,
            Status::Failed => self
                .exit_code
                .and_then(|code| u8::try_from(code).ok())
                .filter(|code| *code != 0)
                .unwrap_or(1),
            _ => 75,
        }
    }

    pub fn summary(&self) -> String {
        let mut lines = vec![
            format!("ORB RESULT V{}", self.version),
            format!("Operation: {}", self.operation_id),
            format!("Trace: {}", self.trace_id),
            format!("Status: {}", self.status.as_str()),
            format!("Duration: {:.0}ms", self.duration_ms),
        ];

        if let Some(code) = self.exit_code {
            lines.push(format!("Exit code: {code}"));
        }

        if let Some(error) = &self.error {
            lines.push(format!("Error: {}", safe_line(&error.code)));
        }

        lines.push(format!("Diagnostics: {}", self.diagnostics.len()));
        lines.push(format!("Artifacts: {}", self.artifacts.len()));
        lines.push(format!("Evidence: {}", self.evidence.len()));
        lines.push(format!("Next actions: {}", self.next_actions.len()));
        lines.push(format!("Retryable: {}", self.retryable));
        lines.push(format!("Resume required: {}", self.resume_required));

        if self.next_cursor.is_some() {
            lines.push("Pagination: continuation available".into());
        }

        lines.join("\n")
    }
}

fn read_bounded(reader: impl Read) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();

    reader
        .take(MAX_RESPONSE_BYTES + 1)
        .read_to_end(&mut bytes)?;

    if bytes.len() as u64 > MAX_RESPONSE_BYTES {
        return Err(invalid("Orb response exceeds size limit"));
    }

    Ok(bytes)
}

/// Render only the validated, bounded summary.
///
/// The renderer's exit status never replaces the operation's
/// semantic exit status. No operation is executed or retried.
pub(crate) fn render_with_rodlog(result: &OrbResult) -> io::Result<()> {
    use std::process::Command;

    let summary = result.summary();

    // The summary contains only validated identifiers, numeric
    // metadata, enum values and fixed labels.
    //
    // printf is executed directly, without shell interpolation.
    let mut command = Command::new("printf");
    command.args(["%s\n", summary.as_str()]);

    match crate::run::execute_with_logs(&mut command) {
        Ok(status) if status.success() => Ok(()),
        Ok(_) => {
            eprintln!("orb: renderer failed; using plain summary");
            println!("{summary}");
            Ok(())
        }
        Err(error) => {
            eprintln!(
                "orb: renderer unavailable ({:?}); using plain summary",
                error.kind()
            );
            println!("{summary}");
            Ok(())
        }
    }
}

pub fn execute(file: Option<PathBuf>, json: bool, pretty: bool) -> io::Result<ExitCode> {
    let input = match file {
        Some(path) => read_bounded(File::open(path)?)?,
        None => read_bounded(io::stdin().lock())?,
    };

    let result = OrbResult::parse(&input)?;

    if json {
        println!(
            "{}",
            serde_json::to_string(&result).map_err(io::Error::other)?
        );
    } else if pretty {
        render_with_rodlog(&result)?;
    } else {
        println!("{}", result.summary());
    }

    Ok(ExitCode::from(result.process_exit_code()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture() -> Value {
        json!({
            "version": 1,
            "operationId": "job-123",
            "traceId": "trace-123",
            "status": "succeeded",
            "durationMs": 1248,
            "exitCode": 0,
            "data": null,
            "error": null,
            "diagnostics": [],
            "artifacts": [],
            "evidence": [{"kind": "job-state"}],
            "nextActions": [],
            "retryable": false,
            "resumeRequired": false,
            "nextCursor": null
        })
    }

    fn parse(value: Value) -> io::Result<OrbResult> {
        OrbResult::parse(&serde_json::to_vec(&value).unwrap())
    }

    fn failure() -> Value {
        let mut value = fixture();

        value["status"] = json!("failed");
        value["exitCode"] = json!(42);
        value["error"] = json!({
            "code": "PROCESS_FAILURE",
            "message": "Process failed",
            "retryable": false,
            "outcomeConfirmed": true,
            "details": null
        });

        value
    }

    #[test]
    fn confirmed_success() {
        assert_eq!(parse(fixture()).unwrap().process_exit_code(), 0);
    }

    #[test]
    fn nested_mcp_protocol() {
        let result = parse(json!({
            "id": "job-123",
            "protocol": fixture()
        }))
        .unwrap();

        assert_eq!(result.status, Status::Succeeded);
    }

    #[test]
    fn rejects_unknown_version() {
        let mut value = fixture();
        value["version"] = json!(2);
        assert!(parse(value).is_err());
    }

    #[test]
    fn rejects_unknown_state() {
        let mut value = fixture();
        value["status"] = json!("unknown");
        assert!(parse(value).is_err());
    }

    #[test]
    fn rejects_missing_evidence() {
        let mut value = fixture();
        value["evidence"] = json!([]);
        assert!(parse(value).is_err());
    }

    #[test]
    fn rejects_missing_nullable_field() {
        let mut value = fixture();
        value.as_object_mut().unwrap().remove("nextCursor");
        assert!(parse(value).is_err());
    }

    #[test]
    fn rejects_contradictory_exit_code() {
        let mut value = fixture();
        value["exitCode"] = json!(1);
        assert!(parse(value).is_err());
    }

    #[test]
    fn running_requires_continuation() {
        let mut value = fixture();
        value["status"] = json!("running");
        value["exitCode"] = Value::Null;
        value["resumeRequired"] = json!(true);

        let result = parse(value).unwrap();

        assert_eq!(result.process_exit_code(), 75);
        assert!(!result.status.is_terminal());
    }

    #[test]
    fn rejects_running_without_continuation() {
        let mut value = fixture();
        value["status"] = json!("running");
        assert!(parse(value).is_err());
    }

    #[test]
    fn preserves_failure_exit_code() {
        assert_eq!(parse(failure()).unwrap().process_exit_code(), 42);
    }

    #[test]
    fn failure_never_exits_zero() {
        let mut value = failure();
        value["exitCode"] = json!(0);
        assert_eq!(parse(value).unwrap().process_exit_code(), 1);
    }

    #[test]
    fn ambiguous_failure_requires_resume() {
        let mut value = failure();
        value["error"]["outcomeConfirmed"] = json!(false);
        value["resumeRequired"] = json!(true);

        assert_eq!(parse(value).unwrap().process_exit_code(), 75);
    }

    #[test]
    fn rejects_ambiguous_retry() {
        let mut value = failure();
        value["error"]["outcomeConfirmed"] = json!(false);
        value["error"]["retryable"] = json!(true);
        value["retryable"] = json!(true);
        value["resumeRequired"] = json!(true);

        assert!(parse(value).is_err());
    }

    #[test]
    fn cancellation_exit_code() {
        let mut value = failure();
        value["status"] = json!("cancelled");
        value["error"]["code"] = json!("CANCELLED");

        assert_eq!(parse(value).unwrap().process_exit_code(), 130);
    }

    #[test]
    fn summary_excludes_arbitrary_payload() {
        let mut value = fixture();
        value["data"] = json!({"secret": "sensitive-value"});

        let summary = parse(value).unwrap().summary();

        assert!(!summary.contains("sensitive-value"));
        assert!(summary.contains("Evidence: 1"));
    }

    #[test]
    fn rejects_terminal_escape_in_identity() {
        let mut value = fixture();
        value["operationId"] = json!("\u{001b}[31m");
        assert!(parse(value).is_err());
    }

    #[test]
    fn rejects_oversized_input() {
        let reader = io::repeat(b'x').take(MAX_RESPONSE_BYTES + 1);
        assert!(read_bounded(reader).is_err());
    }
}
