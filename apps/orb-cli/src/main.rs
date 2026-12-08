//! Orb's command-line entry point.
use clap::{Parser, Subcommand};
use std::{io, process::ExitCode};

mod plugins;
mod watch;

/// Observe Orb runner jobs.
#[derive(Parser)]
#[command(name = "orb", version)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Follow one job or all jobs in real time.
    Watch {
        job_id: Option<String>,
        #[arg(long)]
        repo: Option<String>,
        #[arg(long)]
        task: Option<String>,
        #[arg(long, conflicts_with = "running")]
        failed: bool,
        #[arg(long)]
        running: bool,
    },
}

fn main() -> ExitCode {
    let result: io::Result<()> = match Cli::parse().command {
        Commands::Watch {
            job_id,
            repo,
            task,
            failed,
            running,
        } => watch::run(
            job_id.as_deref(),
            watch::Filters {
                repo,
                task,
                state: if failed {
                    Some("failed".into())
                } else if running {
                    Some("running".into())
                } else {
                    None
                },
            },
        ),
    };
    // ExitCode lets Rust unwind normally and release owned resources.
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("orb: {error}");
            ExitCode::FAILURE
        }
    }
}
