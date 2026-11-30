import { useEffect, useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import Fuse from "fuse.js";
import { fileStateKey, useFileState } from "./file-persistence";
import { Folder, FileCode, Search } from "lucide-react";
type Entry = { name: string; path: string; type: string };
function Directory({
  repo,
  ref,
  path,
  selected,
  onOpen,
  onSeen,
}: {
  repo: string;
  ref: string;
  path: string;
  selected: string;
  onOpen: (path: string) => void;
  onSeen: (entries: Entry[]) => void;
}) {
  const query = useQuery({
    queryKey: ["intelligence-directory", repo, ref, path],
    queryFn: async ({ signal }): Promise<Entry[]> => {
      const response = await fetch(
        "/v1/github/" +
          repo.split("/").map(encodeURIComponent).join("/") +
          "/files?" +
          new URLSearchParams({ path, ref }),
        { signal, credentials: "include", redirect: "error" },
      );
      if (!response.ok) throw Error("HTTP " + response.status);
      const result = await response.json();
      return Array.isArray(result.data) ? result.data : [];
    },
    staleTime: 60000,
  });
  useEffect(() => {
    if (query.data) onSeen(query.data);
  }, [query.data, onSeen]);
  if (query.isPending) return <p className="text-xs">Loading…</p>;
  if (query.isError) return <p role="alert">{query.error.message}</p>;
  return (
    <div className="pl-3">
      {[...(query.data ?? [])]
        .sort(
          (a, b) =>
            Number(b.type === "dir") - Number(a.type === "dir") ||
            a.name.localeCompare(b.name),
        )
        .map((entry) =>
          entry.type === "dir" ? (
            <FolderRow
              key={entry.path}
              entry={entry}
              {...{ repo, ref, selected, onOpen, onSeen }}
            />
          ) : entry.type === "file" ? (
            <button
              key={entry.path}
              title={entry.path}
              aria-current={entry.path === selected ? "true" : undefined}
              className="flex w-full items-center gap-1 rounded px-1 py-1 text-left text-xs hover:bg-muted aria-[current=true]:bg-muted"
              onClick={() => onOpen(entry.path)}
            >
              <FileCode size={14} />
              <span className="truncate">{entry.name}</span>
            </button>
          ) : null,
        )}
    </div>
  );
}
function FolderRow({
  entry,
  ...props
}: Omit<Parameters<typeof Directory>[0], "path"> & { entry: Entry }) {
  const [open, setOpen] = useFileState(
    fileStateKey(props.repo, props.ref, "folder", entry.path),
    false,
  );
  return (
    <div>
      <button
        aria-expanded={open}
        className="flex items-center gap-1 py-1 text-xs"
        onClick={() => setOpen(!open)}
      >
        <span>{open ? "▾" : "▸"}</span>
        <Folder size={14} />
        {entry.name}
      </button>
      {open && <Directory {...props} path={entry.path} />}
    </div>
  );
}
export function FileNavigation({
  repo,
  ref,
  selected,
  onOpen,
  related,
}: {
  repo: string;
  ref: string;
  selected: string;
  onOpen: (path: string, revision?: string) => void;
  related: string[];
}) {
  const [seen, setSeen] = useState<string[]>([]);
  const [recent, setRecent] = useFileState<string[]>(
    fileStateKey(repo, ref, "recent"),
    [],
  );
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const onSeen = useMemo(
    () => (entries: Entry[]) =>
      setSeen((old) => [
        ...new Set([
          ...old,
          ...entries.filter((e) => e.type === "file").map((e) => e.path),
        ]),
      ]),
    [],
  );
  const index = useQuery({
    queryKey: ["file-path-index", repo, ref],
    enabled: open,
    staleTime: /^[a-f0-9]{40}$/.test(ref) ? Infinity : 30000,
    retry: false,
    queryFn: async ({
      signal,
    }): Promise<{ sha: string; paths: string[]; complete: boolean }> => {
      const response = await fetch("/v1/files/index", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repository: repo, ref }),
        signal,
      });
      if (!response.ok) throw Error("Repository index unavailable");
      return response.json();
    },
  });
  const paths = useMemo(
    () =>
      index.data?.complete
        ? index.data.paths
        : [...new Set([...(index.data?.paths ?? []), ...seen, ...related])],
    [index.data, seen, related],
  );
  const fuse = useMemo(() => new Fuse(paths, { threshold: 0.4 }), [paths]);
  const results = q
    ? fuse.search(q, { limit: 50 }).map((r) => r.item)
    : [
        ...new Set([...recent.filter((p) => paths.includes(p)), ...paths]),
      ].slice(0, 50);
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  const choose = (path: string) => {
    setRecent((old) => [path, ...old.filter((p) => p !== path)].slice(0, 50));
    onOpen(path, index.data?.paths.includes(path) ? index.data.sha : undefined);
    setOpen(false);
  };
  return (
    <aside className="grid gap-2 rounded-md border p-2">
      <button
        className="flex items-center gap-2 text-sm"
        onClick={() => setOpen(!open)}
      >
        <Search size={14} /> Quick open <kbd>⌘K</kbd>
      </button>
      {open && (
        <div className="rounded border p-2">
          <input
            autoFocus
            value={q}
            placeholder="Search repository files…"
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") setOpen(false);
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((v) =>
                  Math.min(v + 1, Math.max(0, results.length - 1)),
                );
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((v) => Math.max(0, v - 1));
              }
              if (e.key === "Enter" && results[active]) choose(results[active]);
            }}
          />
          <p className="text-xs">
            {index.isFetching
              ? "Indexing repository…"
              : index.data?.complete
                ? paths.length + " repository files"
                : "Partial index · " + paths.length + " discovered files"}
          </p>
          {results.map((p, i) => (
            <button
              key={p}
              className={
                "block w-full truncate text-left text-xs p-1 " +
                (i === active ? "bg-muted" : "")
              }
              onClick={() => choose(p)}
            >
              {p}
            </button>
          ))}
        </div>
      )}
      <div className="max-h-96 overflow-auto">
        <Directory {...{ repo, ref, selected, onOpen, onSeen }} path="" />
      </div>
    </aside>
  );
}
