import {
  GitCommit,
  GitPullRequest,
  CircleDot,
  ExternalLink,
} from "lucide-react";
type Item = Record<string, unknown>;
function record(value: unknown): Item {
  return value && typeof value === "object" ? (value as Item) : {};
}
function str(value: unknown) {
  return typeof value === "string" ? value : "";
}
export function FileTimeline({
  commits,
  pulls,
  issues,
}: {
  commits?: unknown[];
  pulls?: unknown[];
  issues?: unknown[];
}) {
  return (
    <div className="grid gap-2">
      {[
        { label: "Commits", icon: GitCommit, items: commits },
        { label: "Pull requests", icon: GitPullRequest, items: pulls },
        { label: "Issues", icon: CircleDot, items: issues },
      ].map(({ label, icon: Icon, items }) => (
        <details key={label} className="rounded-md border">
          <summary className="flex cursor-pointer list-none items-center gap-2 p-2 text-sm">
            <Icon size={15} />
            <span className="flex-1">{label}</span>
            <span className="text-xs text-muted-foreground">
              {items?.length ?? "—"}
            </span>
          </summary>
          {(items ?? []).map((raw, i) => {
            const item = record(raw);
            const url = str(item.url) || str(item.html_url);
            const safe = url.startsWith("https://github.com/");
            const id =
              str(item.sha).slice(0, 8) ||
              (typeof item.number === "number" ? "#" + item.number : "");
            const title =
              str(item.title) || str(item.message).split("\n")[0] || id;
            return (
              <div key={id || i} className="grid gap-1 border-t p-2">
                <div className="flex items-start gap-2">
                  <span className="min-w-0 flex-1 break-words text-sm">
                    {title}
                  </span>
                  {safe && (
                    <a
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="Open on GitHub"
                    >
                      <ExternalLink size={14} />
                    </a>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                  <span>{id}</span>
                  <span>{str(item.historicalPath)}</span>
                  <span>{str(item.evidence).replaceAll("_", " ")}</span>
                </div>
                {Array.isArray(item.commits) && (
                  <p className="break-all text-xs text-muted-foreground">
                    Associated commits:{" "}
                    {item.commits.map((c) => str(c).slice(0, 8)).join(", ")}
                  </p>
                )}
                {Array.isArray(item.sources) &&
                  item.sources.map((source, j) => {
                    const s = record(source);
                    return (
                      <p
                        key={j}
                        className="break-all text-xs text-muted-foreground"
                      >
                        {str(s.reference)} · {str(s.kind)}{" "}
                        {str(s.source).slice(0, 12)}
                      </p>
                    );
                  })}
              </div>
            );
          })}
          {!items?.length && (
            <p className="p-2 text-xs text-muted-foreground">
              {items ? "No evidence in this result" : "Not available"}
            </p>
          )}
        </details>
      ))}
    </div>
  );
}
