import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";

type Job = {
  id: string;
  repository: string;
  task: string;
  state: string;
  sha: string;
  started_at: number | null;
  finished_at: number | null;
};
type Event = { seq: number; stream: string; data: string; createdAt: number };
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
    if (!valid) return;
    const controller = new AbortController();
    let cursor = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const page = await read<Page>(
          id + "/logs?after=" + cursor,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setEvents((old) =>
          [...old, ...page.events.filter((e) => e.seq > cursor)].slice(-10000),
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
  const visible = events.filter((e) =>
    e.data.toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <section className="explorer">
      <p className="eyebrow">RUNNER OPERATIONS</p>
      <h1>Live jobs</h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const value = new FormData(e.currentTarget).get("id");
          if (typeof value === "string")
            location.assign("/jobs/" + encodeURIComponent(value.trim()));
        }}
      >
        <input
          name="id"
          defaultValue={id}
          placeholder="Job UUID"
          required
          style={{ fontSize: 16 }}
        />
        <button type="submit">Open job</button>
      </form>
      {job.data && (
        <p>
          <strong>{job.data.state}</strong> · {job.data.repository} ·{" "}
          {job.data.task} · {job.data.sha.slice(0, 7)}
        </p>
      )}
      {job.error && <p role="alert">{job.error.message}</p>}
      {error && <p role="alert">Reconnecting: {error}</p>}
      {valid && (
        <>
          <div className="toolbar">
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search logs"
              style={{ fontSize: 16 }}
            />
            <button onClick={() => setFollow((v) => !v)} aria-pressed={follow}>
              Follow
            </button>
            <button
              onClick={() =>
                void navigator.clipboard.writeText(
                  visible.map((e) => e.data).join(""),
                )
              }
            >
              Copy
            </button>
          </div>
          <div
            ref={terminal}
            style={{
              background: "#101014",
              color: "#e4e4e7",
              borderRadius: 8,
              padding: 12,
              height: "55vh",
              overflow: "auto",
              fontFamily: "monospace",
              fontSize: 12,
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
            }}
          >
            {visible.map((e) => (
              <div key={e.seq}>
                <span style={{ color: "#a1a1aa" }}>
                  {new Date(e.createdAt).toLocaleTimeString()}{" "}
                </span>
                <span
                  style={{
                    color: e.stream === "stderr" ? "#fbbf24" : "inherit",
                  }}
                >
                  {e.data}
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
