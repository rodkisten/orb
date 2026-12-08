import { useEffect, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { useQuery } from "@tanstack/react-query";
import {
  FolderTree,
  Code2,
  Network,
  GitBranch,
  SlidersHorizontal,
  GitCommit,
  GitPullRequest,
  CircleAlert,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { FileInspector } from "./file-inspector";
import { FileTimeline } from "./file-timeline";
import { FileNavigation } from "./file-navigation";
import { FilePreview } from "./file-preview";
import { FileBranches } from "./file-branches";
export type FileQuery = {
  repository: string;
  path: string;
  ref: string;
  depth: number;
};
type Ranked = {
  target: string;
  score: number;
  confirmed: boolean;
  evidence: unknown[];
};
type Result = {
  sha: string;
  path: string;
  complete: boolean;
  warnings?: unknown[];
  items?: {
    rankedFiles?: Ranked[];
    commits?: unknown[];
    pullRequests?: unknown[];
    issues?: unknown[];
    tests?: unknown[] | null;
  };
  timings?: { totalMs?: number };
  cacheHit?: boolean | null;
};
export function FileIntelligenceExplorer({
  value,
  onChange,
  endpoint = "/v1/files/related",
  repositories = [],
}: {
  value: FileQuery;
  onChange: (value: FileQuery) => void;
  endpoint?: string;
  repositories?: string[];
}) {
  const query = useQuery({
    queryKey: ["file-intelligence", endpoint, value],
    enabled: false,
    retry: false,
    queryFn: async ({ signal }): Promise<Result> => {
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repository: value.repository,
          path: value.path,
          ref: value.ref,
          depth: Number(value.depth),
          page: 1,
          limit: 3,
        }),
        signal,
      });
      if (!response.ok) {
        const problem = (await response.json().catch(() => null)) as {
          message?: unknown;
          error?: unknown;
        } | null;
        const detail = problem?.message ?? problem?.error;
        throw new Error(
          "File intelligence unavailable (" +
            response.status +
            ")" +
            (typeof detail === "string" ? ": " + detail.slice(0, 300) : ""),
        );
      }
      return response.json();
    },
  });
  const data = query.data;
  const [compact, setCompact] = useState(
    () => window.matchMedia("(max-width: 767px)").matches,
  );
  const [mobilePanel, setMobilePanel] = useState<
    "files" | "code" | "relations"
  >("files");
  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const update = () => setCompact(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const navigation = /^[\w.-]+\/[\w.-]+$/.test(value.repository) && (
    <FileNavigation
      key={value.repository + ":" + (data?.sha ?? value.ref)}
      repo={value.repository}
      ref={data?.sha ?? value.ref}
      selected={value.path}
      related={data?.items?.rankedFiles?.map((file) => file.target) ?? []}
      onOpen={(path) => (onChange({ ...value, path }), setMobilePanel("code"))}
    />
  );
  const preview = /^[\w.-]+\/[\w.-]+$/.test(value.repository) && (
    <FilePreview
      key={value.repository + ":" + value.ref}
      repo={value.repository}
      revision={value.ref}
      path={value.path}
      onOpen={(path) => onChange({ ...value, path })}
    />
  );
  const relations = (
    <>
      {" "}
      {query.isError && (
        <p role="alert" className="error">
          {query.error.message}
        </p>
      )}
      {data && (
        <div className="grid gap-4 mt-4">
          <div className="flex flex-wrap gap-3 text-sm">
            <span className="flex items-center gap-1">
              <GitCommit size={14} />
              {data.sha.slice(0, 8)}
            </span>
            <span>{data.timings?.totalMs ?? "—"} ms</span>
            <span>
              Cache:{" "}
              {data.cacheHit == null
                ? "unknown"
                : data.cacheHit
                  ? "hit"
                  : "miss"}
            </span>
            {!data.complete && (
              <span className="flex items-center gap-1">
                <CircleAlert size={14} />
                Partial evidence
              </span>
            )}
          </div>
          <div className="grid grid-cols-3 gap-2 text-sm">
            <span>{data.items?.rankedFiles?.length ?? 0} related files</span>
            <span>
              <GitPullRequest size={14} />
              {data.items?.pullRequests?.length ?? 0} PRs
            </span>
            <span>{data.items?.issues?.length ?? 0} issues</span>
          </div>
          <FileInspector
            path={data.path}
            files={data.items?.rankedFiles ?? []}
            onOpen={(path) => {
              onChange({ ...value, path });
              setMobilePanel("code");
            }}
          />
          <FileTimeline
            commits={data.items?.commits}
            pulls={data.items?.pullRequests}
            issues={data.items?.issues}
          />
          {data.items?.tests == null && <p>Static test index unavailable.</p>}
          {!!data.warnings?.length && (
            <details>
              <summary>Analysis warnings ({data.warnings.length})</summary>
              <pre className="overflow-auto text-xs">
                {JSON.stringify(data.warnings, null, 2)}
              </pre>
            </details>
          )}
        </div>
      )}
    </>
  );
  return (
    <section className="grid w-full min-w-0 max-w-full grid-cols-[minmax(0,1fr)] gap-2 overflow-hidden p-2">
      <div className="flex min-w-0 items-center gap-2">
        <FolderTree size={18} className="shrink-0 text-muted-foreground" />
        <select
          aria-label="Repository"
          className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1 text-base"
          value={value.repository}
          onChange={(event) => {
            onChange({
              ...value,
              repository: event.target.value,
              path: "",
              ref: "main",
            });
            setMobilePanel("files");
          }}
        >
          <option value="">Select repository</option>
          {[
            ...new Set([
              ...repositories,
              ...(value.repository ? [value.repository] : []),
            ]),
          ].map((repo) => (
            <option key={repo} value={repo}>
              {repo.split("/").at(-1)}
            </option>
          ))}
        </select>
        <details className="relative shrink-0">
          <summary
            aria-label="Revision and analysis settings"
            className="list-none rounded-md border p-2 cursor-pointer"
          >
            <SlidersHorizontal size={16} />
          </summary>
          <div className="absolute right-0 z-30 mt-1 grid w-64 gap-2 rounded-md border bg-background p-3 shadow-lg">
            <label className="grid gap-1 text-xs">
              Revision
              <input
                className="text-base"
                value={value.ref}
                onChange={(e) => onChange({ ...value, ref: e.target.value })}
              />
            </label>
            <label className="grid gap-1 text-xs">
              Depth
              <select
                value={value.depth}
                onChange={(e) =>
                  onChange({ ...value, depth: Number(e.target.value) })
                }
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          </div>
        </details>
      </div>
      <div className="flex min-w-0 items-center gap-2 border-b pb-2 text-xs text-muted-foreground">
        <GitBranch size={14} />
        <FileBranches
          repo={value.repository}
          revision={value.ref}
          onSelect={(ref) => {
            onChange({ ...value, ref, path: "" });
            setMobilePanel("files");
          }}
        />
        <span className="flex-1 truncate text-right">
          {value.path || "No file selected"}
        </span>
        <Button
          size="sm"
          variant="outline"
          disabled={!value.path || query.isFetching}
          onClick={() => {
            setMobilePanel("relations");
            void query.refetch();
          }}
        >
          <Network size={14} />
          {query.isFetching ? "Analyzing" : "Analyze"}
        </Button>
      </div>
      {!value.repository ? (
        <div className="grid min-h-48 place-content-center gap-2 text-center text-muted-foreground">
          <FolderTree className="mx-auto" size={32} />
          <p className="text-sm">Choose a repository to browse its files.</p>
        </div>
      ) : compact ? (
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
          <div
            className="flex min-w-0 gap-1 overflow-x-auto"
            role="group"
            aria-label="Explorer panels"
          >
            {(["files", "code", "relations"] as const).map((panel) => (
              <Button
                key={panel}
                type="button"
                size="sm"
                variant={mobilePanel === panel ? "secondary" : "ghost"}
                aria-pressed={mobilePanel === panel}
                onClick={() => setMobilePanel(panel)}
              >
                {panel === "files" ? (
                  <FolderTree size={14} />
                ) : panel === "code" ? (
                  <Code2 size={14} />
                ) : (
                  <Network size={14} />
                )}
                {panel}
              </Button>
            ))}
          </div>
          <div hidden={mobilePanel !== "files"}>{navigation}</div>
          <div
            className="min-w-0 max-w-full overflow-hidden"
            hidden={mobilePanel !== "code"}
          >
            {preview}
          </div>
          <div hidden={mobilePanel !== "relations"}>{relations}</div>
        </div>
      ) : (
        <Group
          orientation="horizontal"
          className="min-h-[480px] rounded-md border"
        >
          <Panel defaultSize="22%" minSize="15%">
            <div className="p-2 overflow-auto">{navigation}</div>
          </Panel>
          <Separator className="w-1 bg-border hover:bg-primary" />
          <Panel defaultSize="48%" minSize="25%">
            <div className="p-2 min-w-0">{preview}</div>
          </Panel>
          <Separator className="w-1 bg-border hover:bg-primary" />
          <Panel defaultSize="30%" minSize="20%">
            <div className="p-2 overflow-auto">{relations}</div>
          </Panel>
        </Group>
      )}
    </section>
  );
}
