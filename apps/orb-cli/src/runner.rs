//! Native CLI for isolated runner execution.

use clap::{Args, Subcommand};
use serde_json::{json, Value};
use std::{
    fs::File,
    io::{self, Read},
    path::PathBuf,
    process::ExitCode,
};

use crate::{mcp_transport, protocol::OrbResult};

const MAX_MANIFEST_BYTES: u64 = 65536;

#[derive(Args)]
pub struct Runner {
    /// Emit machine-readable JSON.
    #[arg(long, global = true, conflicts_with = "pretty")]
    json: bool,

    /// Render versioned operation summaries through Rodlog.
    #[arg(long, global = true)]
    pretty: bool,

    #[command(subcommand)]
    action: Action,
}

#[derive(Args)]
struct Repository {
    #[arg(long)]
    repository: String,
}

#[derive(Args)]
struct Operation {
    #[command(flatten)]
    repository: Repository,

    #[arg(long)]
    operation_id: String,
}

#[derive(Args)]
struct Execution {
    #[command(flatten)]
    operation: Operation,

    #[arg(long)]
    sha: String,

    #[arg(long)]
    task: String,

    #[arg(last = true)]
    args: Vec<String>,
}

#[derive(Args)]
struct Manifest {
    /// JSON manifest file; use "-" to read stdin.
    #[arg(long)]
    file: PathBuf,
}

#[derive(Args)]
struct Job {
    #[command(flatten)]
    repository: Repository,

    #[arg(long)]
    job_id: String,
}

#[derive(Args)]
struct Session {
    #[command(flatten)]
    repository: Repository,

    #[arg(long)]
    session_id: String,
}

#[derive(Subcommand)]
enum Action {
    /// Discover execution capabilities.
    Capabilities(Repository),

    /// Submit an isolated task at an immutable commit.
    Exec(Execution),

    /// Submit an atomic execution batch.
    Batch(Manifest),

    /// Submit independent parallel tasks.
    Parallel(Manifest),

    /// Submit or inspect a persistent execution DAG.
    Pipeline {
        #[command(subcommand)]
        action: PipelineAction,
    },

    /// Wait for an existing job.
    Wait {
        #[command(flatten)]
        job: Job,

        #[arg(long, default_value_t = 10000, value_parser = clap::value_parser!(u32).range(100..=20000))]
        timeout_ms: u32,
    },

    /// Retry a confirmed failed job.
    Retry {
        #[command(flatten)]
        job: Job,

        #[arg(long)]
        operation_id: String,
    },

    /// Manage immutable execution sessions.
    Session {
        #[command(subcommand)]
        action: SessionAction,
    },
}

#[derive(Subcommand)]
enum PipelineAction {
    Submit(Manifest),
    Status(Operation),
}

#[derive(Subcommand)]
enum SessionAction {
    Open {
        #[command(flatten)]
        session: Session,

        #[arg(long)]
        sha: String,
    },

    Exec {
        #[command(flatten)]
        session: Session,

        #[arg(long)]
        execution_id: String,

        #[arg(long)]
        task: String,

        #[arg(last = true)]
        args: Vec<String>,
    },

    Status(Session),
    Close(Session),
}

fn read_manifest(reader: impl Read) -> io::Result<Value> {
    let mut bytes = Vec::new();

    reader
        .take(MAX_MANIFEST_BYTES + 1)
        .read_to_end(&mut bytes)?;

    if bytes.len() as u64 > MAX_MANIFEST_BYTES {
        return Err(io::Error::other("manifest exceeds size limit"));
    }

    let value: Value = serde_json::from_slice(&bytes).map_err(io::Error::other)?;

    if !value.is_object() {
        return Err(io::Error::other("manifest must be a JSON object"));
    }

    Ok(value)
}

impl Manifest {
    fn read(self) -> io::Result<Value> {
        if self.file.as_os_str() == "-" {
            read_manifest(io::stdin().lock())
        } else {
            read_manifest(File::open(self.file)?)
        }
    }
}

impl Operation {
    fn payload(self) -> Value {
        json!({
            "repository": self.repository.repository,
            "operationId": self.operation_id,
        })
    }
}

impl Session {
    fn payload(self) -> Value {
        json!({
            "repository": self.repository.repository,
            "sessionId": self.session_id,
        })
    }
}

fn session_request(action: SessionAction) -> (&'static str, Value) {
    match action {
        SessionAction::Open { session, sha } => {
            let mut input = session.payload();
            input["sha"] = json!(sha);

            ("runner_session_open", input)
        }

        SessionAction::Exec {
            session,
            execution_id,
            task,
            args,
        } => {
            let mut input = session.payload();

            input["executionId"] = json!(execution_id);
            input["task"] = json!(task);

            if !args.is_empty() {
                input["args"] = json!(args);
            }

            ("runner_session_exec", input)
        }

        SessionAction::Status(session) => ("runner_session_status", session.payload()),

        SessionAction::Close(session) => ("runner_session_close", session.payload()),
    }
}

fn request(action: Action) -> io::Result<(&'static str, Value)> {
    Ok(match action {
        Action::Capabilities(repo) => (
            "runner_capabilities",
            json!({"repository": repo.repository}),
        ),

        Action::Exec(execution) => {
            let mut input = execution.operation.payload();

            input["sha"] = json!(execution.sha);
            input["task"] = json!(execution.task);

            if !execution.args.is_empty() {
                input["args"] = json!(execution.args);
            }

            ("runner_exec", input)
        }

        Action::Batch(manifest) => ("runner_exec_batch", manifest.read()?),

        Action::Parallel(manifest) => ("runner_parallel", manifest.read()?),

        Action::Pipeline { action } => match action {
            PipelineAction::Submit(manifest) => ("runner_pipeline", manifest.read()?),

            PipelineAction::Status(operation) => ("runner_pipeline_status", operation.payload()),
        },

        Action::Wait { job, timeout_ms } => (
            "runner_exec_wait",
            json!({
                "repository": job.repository.repository,
                "jobId": job.job_id,
                "timeoutMs": timeout_ms,
            }),
        ),

        Action::Retry { job, operation_id } => (
            "runner_retry_failed",
            json!({
                "repository": job.repository.repository,
                "jobId": job.job_id,
                "operationId": operation_id,
            }),
        ),

        Action::Session { action } => session_request(action),
    })
}

fn legacy_exit(tool: &str, value: &Value) -> u8 {
    if value.get("error").is_some_and(|error| !error.is_null()) {
        return if value["outcomeConfirmed"] == false {
            75
        } else {
            1
        };
    }

    if matches!(
        tool,
        "runner_exec"
            | "runner_exec_batch"
            | "runner_parallel"
            | "runner_session_exec"
            | "runner_retry_failed"
    ) {
        return 75;
    }

    match value["state"].as_str() {
        Some("queued" | "running" | "closing") => 75,
        Some("failed" | "timed_out") => 1,
        Some("canceled" | "cancelled") => 130,
        Some("succeeded" | "open" | "closed") => 0,
        _ if tool == "runner_pipeline" => 75,
        _ if tool == "runner_pipeline_status" => 75,
        _ if tool == "runner_exec_wait" => 75,
        _ => 0,
    }
}

fn render(tool: &str, value: &Value, json_output: bool, pretty: bool) -> io::Result<ExitCode> {
    if value.get("protocol").is_some_and(Value::is_object) || value.get("version").is_some() {
        let bytes = serde_json::to_vec(value).map_err(io::Error::other)?;

        let result = OrbResult::parse(&bytes)?;

        if json_output {
            println!(
                "{}",
                serde_json::to_string(value).map_err(io::Error::other)?
            );
        } else if pretty {
            crate::protocol::render_with_rodlog(&result)?;
        } else {
            println!("{}", result.summary());
        }

        return Ok(ExitCode::from(result.process_exit_code()));
    }

    // Legacy responses remain visible without pretending that
    // successful transport proves successful execution.
    if json_output {
        println!(
            "{}",
            serde_json::to_string(value).map_err(io::Error::other)?
        );
    } else {
        println!(
            "{}",
            serde_json::to_string_pretty(value).map_err(io::Error::other)?
        );
    }

    Ok(ExitCode::from(legacy_exit(tool, value)))
}

pub fn execute(runner: Runner) -> io::Result<ExitCode> {
    let (tool, input) = request(runner.action)?;

    let value = mcp_transport::call(tool, input)?;

    render(tool, &value, runner.json, runner.pretty)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manifest_must_be_object() {
        assert!(read_manifest(&b"[]"[..]).is_err());
        assert!(read_manifest(&b"{}"[..]).is_ok());
    }

    #[test]
    fn manifest_is_bounded() {
        let data = vec![b' '; 65537];

        assert!(read_manifest(data.as_slice()).is_err());
    }

    #[test]
    fn malformed_manifest_is_rejected() {
        assert!(read_manifest(&b"{"[..]).is_err());
    }

    #[test]
    fn accepted_job_requires_continuation() {
        assert_eq!(legacy_exit("runner_exec", &json!({"accepted": true})), 75,);
    }

    #[test]
    fn pipeline_failure_is_not_success() {
        assert_eq!(
            legacy_exit("runner_pipeline_status", &json!({"state": "failed"}),),
            1,
        );
    }

    #[test]
    fn unknown_pipeline_state_requires_continuation() {
        assert_eq!(legacy_exit("runner_pipeline_status", &json!({})), 75,);
    }

    #[test]
    fn ambiguous_mutation_requires_reconciliation() {
        assert_eq!(
            legacy_exit(
                "runner_exec",
                &json!({
                    "error": "RUNNER_TRANSPORT_FAILURE",
                    "outcomeConfirmed": false,
                }),
            ),
            75,
        );
    }

    #[test]
    fn successful_pipeline_exits_zero() {
        assert_eq!(
            legacy_exit("runner_pipeline_status", &json!({"state": "succeeded"}),),
            0,
        );
    }

    #[test]
    fn closing_session_requires_continuation() {
        assert_eq!(
            legacy_exit("runner_session_close", &json!({"state": "closing"}),),
            75,
        );
    }

    #[test]
    fn closed_session_exits_zero() {
        assert_eq!(
            legacy_exit("runner_session_close", &json!({"state": "closed"}),),
            0,
        );
    }

    #[test]
    fn session_status_preserves_identity() {
        let (tool, input) = session_request(SessionAction::Status(Session {
            repository: Repository {
                repository: "rodkisten/orb".into(),
            },
            session_id: "session-001".into(),
        }));

        assert_eq!(tool, "runner_session_status");
        assert_eq!(input["repository"], "rodkisten/orb");
        assert_eq!(input["sessionId"], "session-001");
    }
}
