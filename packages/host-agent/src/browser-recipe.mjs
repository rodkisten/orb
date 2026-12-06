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

const commands = Object.freeze({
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
