import { useState } from "react";
import {
  ArrowDownRight,
  ArrowUpLeft,
  FlaskConical,
  GitCommit,
  FileCode,
  ChevronRight,
  Network,
} from "lucide-react";
import { FileRelationshipGraph } from "./file-relationship-graph";
type Ranked = {
  target: string;
  score: number;
  confirmed: boolean;
  evidence: unknown[];
};
const categories = [
  { kind: "import", label: "Dependencies", icon: ArrowDownRight },
  { kind: "dependent", label: "Dependents", icon: ArrowUpLeft },
  { kind: "test", label: "Tests", icon: FlaskConical },
  { kind: "convention", label: "Possible tests", icon: FlaskConical },
  { kind: "co_change", label: "Changed together", icon: GitCommit },
] as const;
function evidenceKind(value: unknown) {
  return value && typeof value === "object" && "kind" in value
    ? value.kind
    : undefined;
}
export function FileInspector({
  path,
  files,
  onOpen,
}: {
  path: string;
  files: Ranked[];
  onOpen: (path: string) => void;
}) {
  const [graph, setGraph] = useState(false);
  const [filter, setFilter] = useState("");
  const filtered = files.filter((file) =>
    file.target.toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          RELATIONSHIPS
        </span>
        <button
          type="button"
          aria-pressed={graph}
          onClick={() => setGraph(!graph)}
          className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs"
        >
          <Network size={14} />
          {graph ? "List" : "Graph"}
        </button>
      </div>
      {graph ? (
        <FileRelationshipGraph path={path} files={files} onSelect={onOpen} />
      ) : (
        <>
          <input
            aria-label="Filter related files"
            placeholder="Filter files…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="min-w-0 rounded-md border bg-background px-2 py-1 text-base"
          />
          {categories.map(({ kind, label, icon: Icon }) => {
            const matches = filtered.filter((file) =>
              file.evidence.some((e) => evidenceKind(e) === kind),
            );
            return (
              <details
                key={kind}
                open={matches.length > 0}
                className="min-w-0 rounded-md border"
              >
                <summary className="flex cursor-pointer list-none items-center gap-2 px-2 py-2 text-sm">
                  <Icon size={15} className="text-muted-foreground" />
                  <span className="flex-1">{label}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {matches.length}
                  </span>
                  <ChevronRight size={12} />
                </summary>
                {matches.map((file) => (
                  <button
                    key={file.target}
                    type="button"
                    onClick={() => onOpen(file.target)}
                    className="flex w-full min-w-0 items-center gap-2 border-t px-2 py-2 text-left hover:bg-muted"
                  >
                    <FileCode
                      size={15}
                      className="shrink-0 text-muted-foreground"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">
                        {file.target.split("/").at(-1)}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {file.target}
                      </span>
                    </span>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {file.score}
                    </span>
                  </button>
                ))}
                {!matches.length && (
                  <p className="px-2 pb-2 text-xs text-muted-foreground">
                    No matching evidence
                  </p>
                )}
              </details>
            );
          })}
        </>
      )}
    </div>
  );
}
