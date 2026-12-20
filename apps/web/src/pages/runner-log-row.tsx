type Event = {
  seq: number;
  data: string;
  type?: string;
  argv?: string[];
  status?: string;
  exitCode?: number | null;
  durationMs?: number;
  createdAt: number;
  jobId?: string;
  repository?: string;
  task?: string;
  commandId?: string;
  cwd?: string;
};

function stage(event: Event): Record<string, unknown> | null {
  const match = event.data?.trim().match(/^\[orb-runner\]\s+(\{.*\})$/);
  if (!match) return null;
  try {
    const value = JSON.parse(match[1]);
    return value &&
      (typeof value.stage === "string" || typeof value.code === "string")
      ? value
      : null;
  } catch {
    return null;
  }
}

export function runnerLabel(event: Event): string {
  if (event.type === "command.started")
    return event.argv?.join(" ") ?? "Command";
  if (event.type === "command.finished")
    return `${event.status} · exit ${event.exitCode ?? "?"} · ${event.durationMs ?? "?"}ms`;
  return event.data ?? "";
}

export function RunnerLogRow({
  event,
  showJob,
}: {
  event: Event;
  showJob: boolean;
}) {
  const meta = stage(event);
  const started = event.type === "command.started";
  const finished = event.type === "command.finished";
  const failed =
    typeof meta?.code === "string" ||
    (finished &&
      (event.status === "failed" ||
        (event.exitCode != null && event.exitCode !== 0)));
  const success = finished && !failed && event.status === "succeeded";
  const title = meta
    ? String(meta.stage ?? meta.code).replaceAll("_", " ")
    : runnerLabel(event);
  return (
    <div
      className={`min-w-0 border-b border-border/40 px-2 py-2 ${started || finished ? "my-1 rounded-md bg-muted" : ""}`}
    >
      <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
        <time>{new Date(event.createdAt).toLocaleTimeString()}</time>
        {showJob && event.jobId && (
          <a href={"/jobs/" + event.jobId} className="hover:underline">
            {event.repository || event.jobId.slice(0, 8)} · {event.task}
          </a>
        )}
        {event.commandId && <span>{event.commandId.slice(0, 8)}</span>}
        {meta?.cacheHit === false && (
          <span className="text-amber-500">Cache miss</span>
        )}
        {meta?.cacheHit === true && (
          <span className="text-emerald-500">Cache hit</span>
        )}
        {typeof meta?.durationMs === "number" && (
          <span>{(meta.durationMs / 1000).toFixed(2)}s</span>
        )}
      </div>
      <div
        className={`overflow-x-auto whitespace-pre ${failed ? "text-red-500" : success ? "text-emerald-500" : meta ? "text-muted-foreground" : "text-foreground"} ${started || finished ? "font-semibold" : ""}`}
      >
        {started ? "$ " : success ? "✓ " : failed ? "✕ " : ""}
        {title}
      </div>
      {typeof meta?.message === "string" && (
        <div className="whitespace-pre-wrap break-words text-muted-foreground">
          {meta.message}
        </div>
      )}
      {typeof meta?.exitCode === "number" && (
        <div className="text-muted-foreground">Exit code: {meta.exitCode}</div>
      )}
      {started && event.cwd && (
        <div className="text-muted-foreground">{event.cwd}</div>
      )}
      {meta && (
        <details className="mt-1 text-muted-foreground">
          <summary className="cursor-pointer text-[10px]">Metadata</summary>
          <pre className="overflow-x-auto whitespace-pre">
            {JSON.stringify(meta, null, 2)}
          </pre>
        </details>
      )}
    </div>
  );
}
