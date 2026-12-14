//! Orb's command-line entry point.
use clap::{CommandFactory, FromArgMatches, Parser, Subcommand};
use std::{io, process::ExitCode};

mod plugins;
mod protocol;
mod mcp_transport;
mod runner;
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
    /// Execute and inspect isolated runner tasks.
    Runner(runner::Runner),
    /// Validate and render a versioned Orb operation response.
    Result {
        /// Read a JSON file instead of standard input.
        #[arg(long)]
        file: Option<std::path::PathBuf>,
        /// Emit the validated envelope as JSON.
        #[arg(long)]
        json: bool,
        /// Render the validated summary through Rodlog.
        #[arg(long, conflicts_with = "json")]
        pretty: bool,
    },
    /// Execute a local file or package script.
    Run { target: std::ffi::OsString, #[arg(trailing_var_arg = true, allow_hyphen_values = true)] args: Vec<std::ffi::OsString> },
    /// Generate shell completion setup.
    Completion { shell: clap_complete::Shell, #[arg(long)] static_script: bool },
    /// Query contextual completion candidates for a trusted plugin.
    #[command(hide = true)]
    CompletePlugin {
        #[arg(long, value_enum, default_value = "plain")]
        format: CompletionFormat,
        plugin: String, #[arg(long)] cursor: usize, #[arg(long, default_value = "", allow_hyphen_values = true)] prefix: String, #[arg(last = true)] args: Vec<String> },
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

/// Output encoding for contextual completion consumers.
#[derive(Clone, Copy, clap::ValueEnum)]
enum CompletionFormat {
    Plain,
    Json,
    Tsv,
}

/// Keep shell completion metadata on a single safe line.
fn completion_field(value: Option<&str>) -> String {
    value.unwrap_or_default()
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect()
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

/// Execute native commands without discovering unrelated plugins.
fn native_fast_path() -> Option<io::Result<ExitCode>> {
    if std::env::var_os("COMPLETE").is_some() {
        return None;
    }

    let argv: Vec<_> = std::env::args_os().collect();
    let command = argv.get(1)?.to_str()?;

    match command {
        "complete-plugin" => Some(
            complete_plugin(Cli::parse().command)
                .map(|()| ExitCode::SUCCESS)
        ),
        "--version" | "-V" => {
            let _ = Cli::parse();
            None
        }
        "run" | "watch" | "result" | "runner" => Some(
            execute_native(Cli::parse().command)
        ),
        "completion"
            if argv.len() == 3
                && argv[2] == "zsh" =>
        {
            print!("{}", include_str!("plugins/completion.zsh"));
            Some(Ok(ExitCode::SUCCESS))
        }
        _ => None,
    }
}


/// Query only the requested plugin without building the global CLI.
fn complete_plugin(command: Commands) -> io::Result<()> {
    match command {
        Commands::CompletePlugin {
            plugin, cursor, prefix, args, format,
        } => {
            let request = plugins::completion::Request {
                protocol: 1,
                method: "complete",
                args: &args,
                cursor,
                prefix: &prefix,
            };

            let installed = match plugins::registry::root() {
                Some(root) => plugins::registry::resolve(&root, &plugin)?,
                None => None,
            };

            let items = installed.as_ref()
                .map(|p| plugins::completion::query(p, &request))
                .unwrap_or_default();

            match format {
                CompletionFormat::Plain => {
                    for item in items {
                        println!("{}", item.value);
                    }
                }
                CompletionFormat::Json => {
                    println!("{}", serde_json::json!({
                        "items": items
                    }));
                }
                CompletionFormat::Tsv => {
                    for item in items {
                        println!(
                            "{}\t{}\t{}",
                            item.value,
                            completion_field(item.description.as_deref()),
                            completion_field(item.kind.as_deref()),
                        );
                    }
                }
            }

            Ok(())
        },

        _ => unreachable!("expected completion command"),
    }
}


/// Share native execution between fast and full parsing paths.
fn execute_native(command: Commands) -> io::Result<ExitCode> {
    match command {
        Commands::Runner(runner) => runner::execute(runner),
        Commands::Run { target, args } => run::execute(target, args),
        Commands::Result { file, json, pretty } =>
            protocol::execute(file, json, pretty),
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
        ).map(|()| ExitCode::SUCCESS),
        _ => unreachable!("expected native command"),
    }
}

fn run() -> io::Result<ExitCode> {
    if let Some(result) = native_fast_path() {
        return result;
    }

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
        command @ (Commands::Run { .. } | Commands::Result { .. } | Commands::Runner(_)) => {
            return execute_native(command);
        },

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
        command @ Commands::CompletePlugin { .. } => {
            complete_plugin(command)
        },
        Commands::Plugins { action } => plugins::manager::run(action),
        Commands::Ls => {
            println!("run\tExecute local scripts");
            println!("result\tValidate Orb operation responses");
            println!("runner\tExecute isolated runner tasks");
            println!("watch\tFollow Orb jobs");
            println!("ls\tList commands");
            println!("plugins\tManage plugins");
            println!("completion\tGenerate shell completions");
            for plugin in &installed {
                println!("{}\t{}", plugin.manifest.name, plugin.manifest.description.as_deref().unwrap_or(""));
            }
            Ok(())
        },
        command @ Commands::Watch { .. } => {
            return execute_native(command);
        },

    };
    result.map(|()| ExitCode::SUCCESS)
}
