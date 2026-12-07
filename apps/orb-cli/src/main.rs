//! Orb's command-line entry point.
use clap::{Parser, Subcommand};
use std::{io, process::ExitCode};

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
    Watch { job_id: Option<String> },
}

fn main() -> ExitCode {
    let result: io::Result<()> = match Cli::parse().command {
        Commands::Watch { job_id } => watch::run(job_id.as_deref()),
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
