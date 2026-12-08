import { useEffect, useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import Fuse from "fuse.js";
import { fileStateKey, useFileState } from "./file-persistence";
import {
  Folder,
  FolderOpen,
  FileCode,
  FileText,
  FileJson,
  Search,
  ChevronRight,
  ChevronDown,
  FlaskConical,
  Terminal,
  Settings2,
} from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
function FileIcon({ name }: { name: string }) {
  const icon = /(?:\.test\.|\.spec\.)/.test(name)
    ? FlaskConical
    : /\.jsonc?$/.test(name)
      ? FileJson
      : /\.(sh|zsh|bash)$/.test(name)
        ? Terminal
        : /\.(yaml|yml|toml)$/.test(name)
          ? Settings2
          : /\.(md|txt)$/.test(name)
            ? FileText
            : FileCode;
  const Icon = icon;
  return (
    <Icon
      size={15}
      className={
        "shrink-0 " +
        (/(?:\.test\.|\.spec\.)/.test(name)
          ? "text-emerald-500"
          : /\.tsx?$/.test(name)
            ? "text-sky-500"
            : "text-muted-foreground")
      }
    />
  );
}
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
    <div className={path ? "ml-2 border-l border-border/50 pl-2" : "min-w-0"}>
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
              className="flex min-h-8 w-full min-w-0 items-center gap-2 rounded-sm px-2 text-left text-sm hover:bg-muted aria-[current=true]:bg-accent aria-[current=true]:text-accent-foreground"
              onClick={() => onOpen(entry.path)}
            >
              <FileIcon name={entry.name} />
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
        className="flex min-h-8 w-full min-w-0 items-center gap-2 rounded-sm px-1 text-left text-sm hover:bg-muted"
        onClick={() => setOpen(!open)}
      >
        {open ? (
          <ChevronDown size={12} className="shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight size={12} className="shrink-0 text-muted-foreground" />
        )}
        {open ? (
          <FolderOpen size={15} className="shrink-0 text-amber-500" />
        ) : (
          <Folder size={15} className="shrink-0 text-amber-500" />
        )}
        <span className="truncate">{entry.name}</span>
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
    <aside className="grid min-w-0 gap-2">
      <button
        className="flex min-h-9 w-full items-center gap-2 rounded-md border bg-muted/30 px-2 text-left text-sm text-muted-foreground"
        onClick={() => setOpen(true)}
      >
        <Search size={15} /> <span className="flex-1">Find a file…</span>
        <kbd className="rounded border px-1 text-xs">⌘K</kbd>
      </button>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60" />
          <Dialog.Content className="fixed left-1/2 top-[12%] z-50 grid max-h-[70dvh] w-[calc(100%-24px)] max-w-xl -translate-x-1/2 gap-2 overflow-hidden rounded-xl border bg-background p-3 shadow-xl">
            <Dialog.Title className="sr-only">Quick open</Dialog.Title>
            <Dialog.Description className="sr-only">
              Search repository files by name or path
            </Dialog.Description>
            <input
              autoFocus
              className="w-full rounded-md border bg-background px-3 py-2 text-base"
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
                if (e.key === "Enter" && results[active])
                  choose(results[active]);
              }}
            />
            <p className="text-xs">
              {index.isFetching
                ? "Indexing repository…"
                : index.data?.complete
                  ? paths.length + " repository files"
                  : "Partial index · " + paths.length + " discovered files"}
            </p>
            <div className="min-h-0 overflow-y-auto">
              {results.map((p, i) => (
                <button
                  key={p}
                  className={
                    "flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-2 text-left text-sm " +
                    (i === active ? "bg-muted" : "")
                  }
                  onClick={() => choose(p)}
                >
                  <FileIcon name={p} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      {p.split("/").at(-1)}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {p}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <div className="flex items-center justify-between px-1 text-xs font-medium text-muted-foreground">
        <span>EXPLORER</span>
        <span>{repo.split("/").at(-1)}</span>
      </div>
      <div className="max-h-[65dvh] overflow-auto">
        <Directory {...{ repo, ref, selected, onOpen, onSeen }} path="" />
      </div>
    </aside>
  );
}
