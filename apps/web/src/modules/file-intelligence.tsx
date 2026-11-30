import { useEffect, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { useQuery } from "@tanstack/react-query";
import {
  FileSearch,
  GitCommit,
  GitPullRequest,
  CircleAlert,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { FileRelationshipGraph } from "./file-relationship-graph";
import { FileNavigation } from "./file-navigation";
import { FilePreview } from "./file-preview";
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
}: {
  value: FileQuery;
  onChange: (value: FileQuery) => void;
  endpoint?: string;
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
        body: JSON.stringify(value),
        signal,
      });
      if (!response.ok)
        throw new Error(
          "File intelligence unavailable (" + response.status + ")",
        );
      return response.json();
    },
  });
  const data = query.data;
  const [compact, setCompact] = useState(
    () => window.matchMedia("(max-width: 767px)").matches,
  );
  const [mobilePanel, setMobilePanel] = useState<
    "files" | "code" | "relations"
  >("code");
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
      onOpen={(path, revision) => (
        onChange({ ...value, path, ref: revision ?? data?.sha ?? value.ref }),
        setMobilePanel("code")
      )}
    />
  );
  const preview = /^[\w.-]+\/[\w.-]+$/.test(value.repository) && (
    <FilePreview
      key={value.repository + ":" + (data?.sha ?? value.ref)}
      repo={value.repository}
      revision={data?.sha ?? value.ref}
      path={value.path}
      onOpen={(path) =>
        onChange({ ...value, path, ref: data?.sha ?? value.ref })
      }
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
          <h2>Relationship graph</h2>
          <FileRelationshipGraph
            path={data.path}
            files={data.items?.rankedFiles ?? []}
            onSelect={(path) => onChange({ ...value, path, ref: data.sha })}
          />
          <h2>Related files</h2>
          {data.items?.rankedFiles?.map((file) => (
            <details key={file.target} className="rounded-md border p-3">
              <summary className="cursor-pointer break-all">
                {file.target} · {file.score} ·{" "}
                {file.confirmed ? "graph evidence" : "inferred"}
              </summary>
              <pre className="overflow-auto text-xs">
                {JSON.stringify(file.evidence, null, 2)}
              </pre>
            </details>
          ))}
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
    <section className="explorer">
      <div className="heading">
        <div>
          <p className="eyebrow">REPOSITORY INTELLIGENCE</p>
          <h1>File Explorer</h1>
          <p>Discover relationships and evidence at an immutable revision.</p>
        </div>
        <FileSearch size={24} />
      </div>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          void query.refetch();
        }}
      >
        {(["repository", "path", "ref"] as const).map((key) => (
          <label key={key} className="grid gap-1 text-sm">
            {key}
            <input
              required
              value={value[key]}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              onChange={(event) =>
                onChange({ ...value, [key]: event.target.value })
              }
            />
          </label>
        ))}
        <label className="grid gap-1 text-sm">
          Depth
          <select
            value={value.depth}
            onChange={(event) =>
              onChange({ ...value, depth: Number(event.target.value) })
            }
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <Button disabled={query.isFetching || !value.repository || !value.path}>
          {query.isFetching ? "Analyzing…" : "Analyze file"}
        </Button>
      </form>
      {compact ? (
        <div className="grid gap-2">
          <div className="flex gap-2" role="group" aria-label="Explorer panels">
            {(["files", "code", "relations"] as const).map((panel) => (
              <Button
                key={panel}
                type="button"
                aria-pressed={mobilePanel === panel}
                onClick={() => setMobilePanel(panel)}
              >
                {panel}
              </Button>
            ))}
          </div>
          <div hidden={mobilePanel !== "files"}>{navigation}</div>
          <div hidden={mobilePanel !== "code"}>{preview}</div>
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
