import { redactDiagnostic } from "./mcp/redaction";

type RunnerBindings = {
  ORB_RUNNER_URL?: string;
  ORB_RUNNER_TOKEN?: string;
  ORB_RUNNER_ACCESS_ID?: string;
  ORB_RUNNER_ACCESS_SECRET?: string;
};

export async function readRunner(
  env: RunnerBindings,
  id: string,
  after?: number,
) {
  const base = new URL(env.ORB_RUNNER_URL ?? "");
  if (
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    !env.ORB_RUNNER_TOKEN
  )
    throw Error("Runner unavailable");
  const headers = new Headers({
    Authorization: "Bearer " + env.ORB_RUNNER_TOKEN,
  });
  if (env.ORB_RUNNER_ACCESS_ID && env.ORB_RUNNER_ACCESS_SECRET) {
    headers.set("CF-Access-Client-Id", env.ORB_RUNNER_ACCESS_ID);
    headers.set("CF-Access-Client-Secret", env.ORB_RUNNER_ACCESS_SECRET);
  }
  const response = await fetch(
    new URL(
      id === ""
        ? "/jobs/logs?after=" + (after ?? 0)
        : "/jobs/" + id + (after === undefined ? "" : "/logs?after=" + after),
      base,
    ),
    {
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!response.ok)
    return Response.json(
      { error: "Runner request failed" },
      { status: response.status === 404 ? 404 : 502 },
    );
  const data = (await response.json()) as {
    events?: { data: string; encoding: string }[];
  };
  const secrets = [
    env.ORB_RUNNER_TOKEN,
    env.ORB_RUNNER_ACCESS_ID ?? "",
    env.ORB_RUNNER_ACCESS_SECRET ?? "",
  ].filter(Boolean);
  if (Array.isArray(data.events)) {
    for (const event of data.events) {
      if (event.encoding === "base64") {
        const decoded = new TextDecoder().decode(
          Uint8Array.from(atob(event.data), (c) => c.charCodeAt(0)),
        );
        event.data = redactDiagnostic(decoded, secrets);
        event.encoding = "utf8";
      }
    }
  }
  return Response.json(data, { headers: { "cache-control": "no-store" } });
}
