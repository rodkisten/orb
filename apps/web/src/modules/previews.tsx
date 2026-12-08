import { useQuery } from "@tanstack/react-query";
import { ExternalLink, RefreshCw } from "lucide-react";
import { Button } from "../components/ui/button";

const statuses = ["building", "ready", "failed", "removed"] as const;
type Preview = {
  project: string;
  pr_number: number;
  repository: string;
  hostname: string;
  sha: string;
  status: (typeof statuses)[number];
  run_id: string;
  updated_at: number;
};

async function load(endpoint: string): Promise<{ previews: Preview[] }> {
  const response = await fetch(endpoint, { credentials: "include" });
  if (!response.ok)
    throw new Error("Preview registry unavailable (" + response.status + ")");
  return response.json();
}

export type PreviewDashboardProps = {
  endpoint?: string;
  status: "all" | Preview["status"];
  filter: string;
  onStatusChange: (status: "all" | Preview["status"]) => void;
  onFilterChange: (filter: string) => void;
};

export function PreviewDashboard({
  endpoint = "/v1/previews",
  status: selectedStatus,
  filter,
  onStatusChange,
  onFilterChange,
}: PreviewDashboardProps) {
  const query = useQuery({
    queryKey: ["previews", endpoint],
    queryFn: () => load(endpoint),
    refetchInterval: 30000,
  });
  const items = query.data?.previews ?? [];
  const visible = items.filter(
    (item) =>
      (selectedStatus === "all" || item.status === selectedStatus) &&
      [
        item.project,
        item.repository,
        item.hostname,
        String(item.pr_number),
        item.sha,
      ].some((value) => value.toLowerCase().includes(filter.toLowerCase())),
  );
  return (
    <section className="explorer">
      <div className="heading">
        <div>
          <p className="eyebrow">DEPLOYMENT CONTROL PLANE</p>
          <h1>Previews</h1>
          <p>Registered pull request deployments.</p>
        </div>
        <Button
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw size={14} /> Refresh
        </Button>
      </div>
      <div className="toolbar">
        {(["all", ...statuses] as const).map((status) => (
          <Button
            key={status}
            aria-pressed={selectedStatus === status}
            onClick={() => onStatusChange(status)}
          >
            {status} ·{" "}
            {status === "all"
              ? items.length
              : items.filter((item) => item.status === status).length}
          </Button>
        ))}
        <label>
          Search
          <input
            value={filter}
            autoCapitalize="none"
            autoCorrect="off"
            onChange={(event) => onFilterChange(event.target.value)}
          />
        </label>
      </div>
      {query.isPending && <p>Loading previews…</p>}
      {query.isError && (
        <p role="alert" className="error">
          {query.error.message}
        </p>
      )}
      {query.data && (
        <div className="grid gap-3 sm:grid-cols-2">
          {visible.length === 0 && <p>No matching previews.</p>}
          {visible.map((item) => (
            <article
              key={item.hostname}
              className="rounded-lg border border-border bg-card p-3 text-card-foreground"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>
                  {item.project} · PR #{item.pr_number}
                </strong>
                <span>{item.status}</span>
              </div>
              <p className="break-all text-sm text-muted-foreground">
                {item.hostname}
              </p>
              <p className="text-xs text-muted-foreground">
                {item.sha.slice(0, 8)} ·{" "}
                {new Date(item.updated_at).toLocaleString()}
              </p>
              <div className="flex flex-wrap gap-3 text-sm">
                {item.status === "ready" && (
                  <a
                    href={"https://" + item.hostname}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open preview <ExternalLink size={12} />
                  </a>
                )}
                <a
                  href={
                    "https://github.com/" +
                    item.repository +
                    "/pull/" +
                    item.pr_number
                  }
                  target="_blank"
                  rel="noreferrer"
                >
                  Pull request
                </a>
                <a
                  href={
                    "https://github.com/" +
                    item.repository +
                    "/actions/runs/" +
                    item.run_id
                  }
                  target="_blank"
                  rel="noreferrer"
                >
                  CI run
                </a>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
