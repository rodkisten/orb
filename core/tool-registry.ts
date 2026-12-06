/** Ordered tool groups shared by all Orb MCP runtimes. */
export const toolGroups = [
  "registerRunner",
  "registerHostAgent",
  "registerFileIntelligence",
  "registerWorkflows",
  "registerCiDiagnosis",
  "registerPullRequests",
  "registerIssues",
  "registerGit",
  "registerWorkspaceMemory",
  "registerRepositoryFoundation",
  "registerComments",
  "registerConfiguration",
  "registerSecretSync",
] as const;

export type ToolGroup = (typeof toolGroups)[number];
export type ToolRegistrar<Server, Env> = (server: Server, env: Env) => void;
export type ToolRegistry<Server, Env> = Record<
  ToolGroup,
  ToolRegistrar<Server, Env>
>;

export function registerTools<Server, Env>(
  server: Server,
  env: Env,
  registry: ToolRegistry<Server, Env>,
): void {
  for (const group of toolGroups) {
    registry[group](server, env);
  }
}
