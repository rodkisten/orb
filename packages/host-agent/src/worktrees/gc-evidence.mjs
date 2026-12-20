/** Inspect remote PRs without treating unavailable credentials as absence. */
export function createGcEvidence({ store, projects, execute }) {
  return async (session) => {
    const busy = store.hasActiveProjectJobs(session.project);
    const project = projects.get(session.project);
    if (
      busy ||
      !project ||
      project.repository.toLowerCase() !== session.repository.toLowerCase()
    )
      return { busy: true };
    try {
      const { stdout } = await execute(
        "gh",
        [
          "pr",
          "list",
          "--repo",
          project.repository,
          "--head",
          session.branch,
          "--state",
          "open",
          "--limit",
          "1",
          "--json",
          "number",
        ],
        { timeout: 5000, maxBuffer: 16384 },
      );
      const prs = JSON.parse(stdout);
      if (
        !Array.isArray(prs) ||
        prs.some((pr) => !Number.isSafeInteger(pr.number))
      )
        return { busy: true };
      return {
        busy: store.hasActiveProjectJobs(session.project),
        openPr: prs.length > 0,
      };
    } catch {
      return { busy: true };
    }
  };
}
