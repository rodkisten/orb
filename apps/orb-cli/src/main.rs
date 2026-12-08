//! Orb's command-line entry point.
use clap::{CommandFactory, FromArgMatches, Parser, Subcommand};
use std::{io, process::ExitCode};

mod plugins;
mod run;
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
    /// Execute a local file or package script.
    Run { target: std::ffi::OsString, #[arg(trailing_var_arg = true, allow_hyphen_values = true)] args: Vec<std::ffi::OsString> },
    /// Generate shell completion setup.
    Completion { shell: clap_complete::Shell, #[arg(long)] static_script: bool },
    /// Query contextual completion candidates for a trusted plugin.
    #[command(hide = true)]
    CompletePlugin { plugin: String, #[arg(long)] cursor: usize, #[arg(long, default_value = "", allow_hyphen_values = true)] prefix: String, #[arg(last = true)] args: Vec<String> },
    /// Manage installed plugins.
    Plugins { #[command(subcommand)] action: plugins::manager::Action },
    /// List native and installed plugin commands.
    Ls,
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
    match run() {
        Ok(code) => code,
        Err(error) => {
            eprintln!("orb: {error}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> io::Result<ExitCode> {
    // Management must remain accessible even if an installed manifest is broken.
    if std::env::var_os("COMPLETE").is_none() && std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("plugins")) {
        if let Commands::Plugins { action } = Cli::parse().command {
            return plugins::manager::run(action).map(|()| ExitCode::SUCCESS);
        }
    }
    let installed = match plugins::registry::root() {
        Some(root) => plugins::registry::discover(&root)?,
        None => Vec::new(),
    };
    let mut app = Cli::command();
    for plugin in &installed {
        app = app.subcommand(plugins::builder::build(&plugin.manifest)?);
    }
    clap_complete::CompleteEnv::with_factory(|| app.clone()).complete();
    // Delegated roots retain the original parser, including help and unknown flags.
    let original: Vec<_> = std::env::args_os().collect();
    if let Some(name) = original.get(1).and_then(|arg| arg.to_str()) {
        if let Some(plugin) = installed.iter().find(|p| p.manifest.name == name && p.manifest.root_delegated()) {
            let status = plugins::dispatcher::run(plugin, &original[2..])?;
            return Ok(ExitCode::from(status.code().and_then(|code| u8::try_from(code).ok()).unwrap_or(1)));
        }
    }
    let argv: Vec<_> = std::env::args_os().collect();
    let matches = app.clone().get_matches_from(&argv);
    if let Some((name, _)) = matches.subcommand() {
        if let Some(plugin) = installed.iter().find(|p| p.manifest.name == name) {
            let status = plugins::dispatcher::run(plugin, &argv[2..])?;
            return Ok(ExitCode::from(status.code().and_then(|code| u8::try_from(code).ok()).unwrap_or(1)));
        }
    }
    let cli = Cli::from_arg_matches(&matches).map_err(io::Error::other)?;
    let result: io::Result<()> = match cli.command {
        Commands::Run { target, args } => return run::execute(target, args),
        Commands::Completion { shell, static_script } => {
            if static_script {
                clap_complete::generate(shell, &mut app, "orb", &mut io::stdout());
            } else if shell == clap_complete::Shell::Zsh {
                print!("{}", include_str!("plugins/completion.zsh"));
            } else {
                std::env::set_var("COMPLETE", shell.to_string());
                clap_complete::CompleteEnv::with_factory(|| app.clone()).complete();
            }
            Ok(())
        },
        Commands::CompletePlugin { plugin, cursor, prefix, args } => {
            if let Some(installed) = installed.iter().find(|p| p.manifest.name == plugin) {
                let request = plugins::completion::Request { protocol: 1, method: "complete", args: &args, cursor, prefix: &prefix };
                for item in plugins::completion::query(installed, &request) {
                    println!("{}", item.value);
                }
            }
            Ok(())
        },
        Commands::Plugins { action } => plugins::manager::run(action),
        Commands::Ls => {
            println!("run\tExecute local scripts");
            println!("watch\tFollow Orb jobs");
            println!("ls\tList commands");
            println!("plugins\tManage plugins");
            println!("completion\tGenerate shell completions");
            for plugin in &installed {
                println!("{}\t{}", plugin.manifest.name, plugin.manifest.description.as_deref().unwrap_or(""));
            }
            Ok(())
        },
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
    result.map(|()| ExitCode::SUCCESS)
}
