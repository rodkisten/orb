// Operações administrativas fixas para a instalação do ORBrowser.
// Todos os comandos usam o arquivo Compose do checkout confiável do Orb.
const compose = [
  "docker",
  "compose",
  "--project-directory",
  "browser",
  "-f",
  "browser/compose.yaml",
];

const prisma = [
  "docker",
  "compose",
  "--project-directory",
  "browser",
  "-f",
  "browser/compose.prisma.yaml",
];
const capture = (operation) => [
  ...prisma,
  "exec",
  "-T",
  "prisma",
  "node",
  "/opt/prisma/prisma-client.mjs",
  operation,
];

const commands = Object.freeze({
  "prisma-config": [...prisma, "config", "--quiet"],
  "prisma-build": [...prisma, "build", "prisma"],
  "prisma-start": [
    ...prisma,
    "up",
    "-d",
    "--no-build",
    "--wait",
    "--wait-timeout",
    "120",
    "prisma",
  ],
  "prisma-stop": [...prisma, "stop", "prisma"],
  "prisma-health": [
    ...prisma,
    "exec",
    "-T",
    "prisma",
    "/usr/local/bin/orbrowser-healthcheck",
  ],
  "prisma-logs": [...prisma, "logs", "--no-color", "--tail", "100", "prisma"],
  "prisma-capture-start": capture("start"),
  "prisma-capture-stop": capture("stop"),
  "prisma-status": capture("status"),
  "prisma-network": capture("network"),
  "browser-config": [...compose, "config", "--quiet"],
  "browser-build": [...compose, "build", "orbrowser"],
  "browser-start": [
    ...compose,
    "up",
    "-d",
    "--no-build",
    "--wait",
    "--wait-timeout",
    "120",
    "orbrowser",
  ],
  "browser-stop": [...compose, "stop", "orbrowser"],
  "browser-restart": [...compose, "restart", "orbrowser"],
  "browser-health": ["node", "browser/scripts/health.mjs"],
  "browser-logs": [
    ...compose,
    "logs",
    "--no-color",
    "--tail",
    "100",
    "orbrowser",
  ],
  "browser-metrics": [
    "docker",
    "stats",
    "--no-stream",
    "--format",
    "{{json .}}",
    "orbrowser",
  ],
});

export const browserRecipes = Object.freeze(Object.keys(commands));

export function getBrowserPlan(recipe, repository, mode) {
  if (!Object.hasOwn(commands, recipe)) return null;
  if (repository !== "rodkisten/orb") throw new Error("Orb project required");
  if (mode !== "synced")
    throw new Error("Browser recipes require a synced checkout");
  return {
    steps: [{ name: recipe, argv: [...commands[recipe]] }],
    producesBuild: false,
  };
}
