import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../components/ui/button";

type Job = {
  id: string;
  repository: string;
  task: string;
  state: string;
  sha: string;
  started_at: number | null;
  finished_at: number | null;
};
type Event = {
  seq: number;
  stream: string;
  data: string;
  createdAt: number;
  jobId?: string;
  repository?: string;
  task?: string;
  type?: "command.started" | "command.output" | "command.finished";
  commandId?: string;
  argv?: string[];
  cwd?: string;
  status?: string;
  exitCode?: number | null;
  durationMs?: number;
};
type Page = { events: Event[]; nextCursor: number; hasMore: boolean };
async function read<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/v1/jobs/" + path, {
    credentials: "include",
    signal,
  });
  if (!response.ok) throw Error("Runner HTTP " + response.status);
  return response.json();
}
export function RunnerJobs({ id }: { id: string }) {
  const [events, setEvents] = useState<Event[]>([]);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [follow, setFollow] = useState(true);
  const terminal = useRef<HTMLDivElement>(null);
  const valid = /^[0-9a-f-]{36}$/i.test(id);
  const job = useQuery({
    queryKey: ["runner-job", id],
    queryFn: ({ signal }) => read<Job>(id, signal),
    enabled: valid,
    refetchInterval: 2000,
  });
  useEffect(() => {
    setEvents([]);
    setError("");
    if (id && !valid) return;
    const controller = new AbortController();
    let cursor = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const page = await read<Page>(
          (id ? id + "/" : "") + "logs?after=" + cursor,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const previousCursor = cursor;
        setEvents((old) =>
          [...old, ...page.events.filter((e) => e.seq > previousCursor)].slice(
            -10000,
          ),
        );
        cursor = page.nextCursor;
        setError("");
        timer = setTimeout(poll, page.hasMore ? 0 : 1500);
      } catch (e) {
        if (!controller.signal.aborted) {
          setError(String(e));
          timer = setTimeout(poll, 4000);
        }
      }
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, valid]);
  useEffect(() => {
    if (follow && terminal.current)
      terminal.current.scrollTop = terminal.current.scrollHeight;
  }, [events, follow]);
  const label = (e: Event) => {
    if (e.type === "command.started")
      return `━━━ ${e.argv?.join(" ")} · ${e.cwd} ━━━`;
    if (e.type === "command.finished")
      return `━━━ ${e.status} · exit ${e.exitCode ?? "—"} · ${e.durationMs}ms ━━━`;
    return e.data;
  };
  const visible = events.filter((e) =>
    label(e).toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <section className="explorer">
      <p className="eyebrow">RUNNER OPERATIONS</p>
      <h1>Live jobs</h1>
      <p className="text-sm text-muted-foreground">
        Live output across Runner jobs. Filter by job ID to inspect one
        execution.
      </p>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const value = new FormData(e.currentTarget).get("id");
          if (typeof value === "string")
            location.assign(
              value.trim()
                ? "/jobs/" + encodeURIComponent(value.trim())
                : "/jobs",
            );
        }}
      >
        <input
          name="id"
          defaultValue={id}
          placeholder="Filter by job ID"
          className="text-base"
        />
        <Button type="submit">Filter</Button>
        {id && (
          <a href="/jobs" className="text-sm text-muted-foreground">
            Clear filter
          </a>
        )}
      </form>
      {job.data && (
        <p>
          <strong>{job.data.state}</strong> · {job.data.repository} ·{" "}
          {job.data.task} · {job.data.sha.slice(0, 7)}
        </p>
      )}
      {job.error && <p role="alert">{job.error.message}</p>}
      {error && <p role="alert">Reconnecting: {error}</p>}
      {(!id || valid) && (
        <>
          <div className="toolbar">
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search logs"
              className="text-base"
            />
            <Button onClick={() => setFollow((v) => !v)} aria-pressed={follow}>
              Follow
            </Button>
            <Button
              onClick={() =>
                void navigator.clipboard.writeText(
                  visible.map(label).join("\n"),
                )
              }
            >
              Copy
            </Button>
          </div>
          <div
            ref={terminal}
            className="h-[55vh] overflow-auto rounded-lg border border-border bg-card p-3 font-mono text-xs whitespace-pre-wrap break-all text-card-foreground"
          >
            {visible.map((e) => (
              <div
                key={e.seq}
                className={
                  e.type === "command.started" || e.type === "command.finished"
                    ? "my-2 border-y border-border bg-muted px-2 py-2 font-semibold"
                    : "border-b border-border/40 py-1"
                }
              >
                {e.jobId && (
                  <a
                    href={"/jobs/" + e.jobId}
                    className="mr-2 text-xs text-muted-foreground hover:underline"
                  >
                    {e.repository} · {e.task} · {e.jobId.slice(0, 8)}
                  </a>
                )}
                <span className="text-muted-foreground">
                  {new Date(e.createdAt).toLocaleTimeString()}{" "}
                </span>
                <span
                  className={
                    e.stream === "stderr"
                      ? "text-amber-600 dark:text-amber-400"
                      : undefined
                  }
                >
                  {e.commandId && (
                    <span className="mr-2 text-muted-foreground">
                      [{e.commandId.slice(0, 8)}]
                    </span>
                  )}
                  {label(e)}
                </span>
              </div>
            ))}
            {!events.length && "Waiting for logs…"}
          </div>
          <p>{visible.length} visible events · latest 10,000 retained</p>
        </>
      )}
    </section>
  );
}
