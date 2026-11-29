import { spawn } from "node:child_process";

function capture(argv, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0], argv.slice(1), {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve(Buffer.concat(stdout).toString("utf8").trim());
      else
        reject(
          new Error(
            "Infisical authentication failed: " +
              Buffer.concat(stderr).toString("utf8").trim().slice(0, 200),
          ),
        );
    });
  });
}

export async function infisicalEnvironment(project, baseEnv) {
  if (project.env.provider !== "infisical") return { ...baseEnv };
  const env = { ...baseEnv };
  if (project.env.domain) {
    env.INFISICAL_API_URL = project.env.domain;
    env.INFISICAL_DOMAIN = project.env.domain;
  }
  if (!env.INFISICAL_TOKEN) {
    if (!env.INFISICAL_CLIENT_ID || !env.INFISICAL_CLIENT_SECRET)
      throw new Error("Infisical machine identity is not configured");
    env.INFISICAL_TOKEN = await capture(
      [
        "infisical",
        "login",
        "--method=universal-auth",
        "--client-id",
        env.INFISICAL_CLIENT_ID,
        "--client-secret",
        env.INFISICAL_CLIENT_SECRET,
        "--silent",
        "--plain",
      ],
      { cwd: project.directory, env },
    );
  }
  return env;
}

export function wrapWithInfisical(project, argv) {
  if (project.env.provider !== "infisical") return argv;
  return [
    "infisical",
    "run",
    "--projectId=" + project.env.projectId,
    "--env=" + project.env.environment,
    "--path=" + (project.env.path ?? "/"),
    "--",
    ...argv,
  ];
}
