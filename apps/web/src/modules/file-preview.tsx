import { useEffect, useRef, useState } from "react";
import {
  fileStateKey,
  useFileState,
  readScroll,
  saveScroll,
} from "./file-persistence";
import { useQuery } from "@tanstack/react-query";
import { EditorState } from "@codemirror/state";
import { EditorView, gutter, GutterMarker } from "@codemirror/view";
import { RangeSetBuilder, StateField } from "@codemirror/state";
import { basicSetup } from "codemirror";
import { oneDark } from "@codemirror/theme-one-dark";
import {
  X,
  FileCode,
  ChevronRight,
  LockKeyhole,
  Copy,
  LoaderCircle,
} from "lucide-react";
import { toast } from "sonner";
import { prepareCommit } from "./file-commit-plan";


import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { markdown } from "@codemirror/lang-markdown";
import { yaml } from "@codemirror/lang-yaml";

function languageExtension(path: string) {
  if (/\.ya?ml$/i.test(path)) return [yaml()];
  if (/\.(tsx|ts)$/i.test(path)) return [javascript({ typescript: true, jsx: path.endsWith("x") })];
  if (/\.(jsx|js|mjs|cjs)$/i.test(path)) return [javascript({ jsx: path.endsWith("x") })];
  if (/\.json$/i.test(path)) return [json()];
  if (/\.css$/i.test(path)) return [css()];
  if (/\.html?$/i.test(path)) return [html()];
  if (/\.md$/i.test(path)) return [markdown()];
  return [];
}





const darker = EditorView.theme(
  {
    "&": {
      backgroundColor: "#212121",
      color: "#eeffff",
      fontSize: "16px",
      height: "clamp(240px, 48dvh, 900px)",
      maxWidth: "100%",
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
      lineHeight: "1.6",
    },
    ".cm-gutters": {
      backgroundColor: "#212121",
      color: "#757575",
      border: "none",
    },
    ".cm-activeLine": { backgroundColor: "#ffffff08" },
    ".cm-scroller": { overflow: "auto" },
  },
  { dark: true },
);
class ChangedMarker extends GutterMarker {
  elementClass = "orb-changed-line";
}
const changedMarker = new ChangedMarker();
function changedGutter(base: string) {
  const build = (doc: EditorState["doc"]) => {
    const before = base.split("\n");
    const after = doc.toString().split("\n");
    let start = 0;
    while (
      start < before.length &&
      start < after.length &&
      before[start] === after[start]
    )
      start++;
    let end = 0;
    while (
      end < before.length - start &&
      end < after.length - start &&
      before[before.length - 1 - end] === after[after.length - 1 - end]
    )
      end++;
    const builder = new RangeSetBuilder<GutterMarker>();
    if (start !== before.length || start !== after.length) {
      const first = Math.min(start + 1, doc.lines);
      const last = Math.max(first, after.length - end);
      for (let n = first; n <= last; n++)
        builder.add(doc.line(n).from, doc.line(n).from, changedMarker);
    }
    return builder.finish();
  };
  const field = StateField.define({
    create: (state) => build(state.doc),
    update: (value, tr) => (tr.docChanged ? build(tr.state.doc) : value),
  });
  return [
    field,
    gutter({
      class: "orb-change-gutter",
      markers: (view) => view.state.field(field),
    }),
    EditorView.theme({
      ".orb-change-gutter": { width: "4px" },
      ".orb-changed-line": { backgroundColor: "#60a5fa" },
    }),
  ];
}
function CodePreview({
  source,
  base,
  path,
  scrollKey,
  onEdit,
}: {
  onEdit: (text: string) => void;
  source: string;
  base: string;
  path: string;
  scrollKey: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const edit = useRef(onEdit);
  edit.current = onEdit;
  useEffect(() => {
    if (!host.current) return;
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: source,
        extensions: [
  basicSetup,
  oneDark,
  darker,
  changedGutter(base),
  EditorView.updateListener.of((update) => {
    if (update.docChanged) edit.current(update.state.doc.toString());
  }),
  ...languageExtension(path),
],

      }),
    });
    let live = true;
    let touched = false;
    const mark = () => {
      touched = true;
    };
    editor.scrollDOM.addEventListener("scroll", mark);
    void readScroll(scrollKey).then((top) => {
      if (live && !touched) editor.scrollDOM.scrollTop = top;
    });
    return () => {
      live = false;
      editor.scrollDOM.removeEventListener("scroll", mark);
      if (touched) saveScroll(scrollKey, editor.scrollDOM.scrollTop);
      editor.destroy();
    };
    // The initial document is restored on mount; subsequent edits belong to CodeMirror.
  }, [path, scrollKey]);
  return (
    <div
      ref={host}
      className="w-full min-w-0 max-w-full overflow-hidden"
      aria-label="Source editor"
    />
  );
}
export function FilePreview({
  repo,
  revision,
  path,
  onOpen,
}: {
  repo: string;
  revision: string;
  path: string;
  onOpen: (path: string) => void;
}) {
  const [tabs, setTabs, hydrated] = useFileState<string[]>(
    fileStateKey(repo, revision, "tabs"),
    [],
  );
  useEffect(() => {
    if (hydrated && path && !tabs.includes(path))
      setTabs((old) => (old.includes(path) ? old : [...old, path].slice(-20)));
  }, [path, tabs, setTabs, hydrated]);
  const query = useQuery({
    queryKey: ["intelligence-preview", repo, revision, path],
    enabled: !!path,
    staleTime: 60000,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(
        "/v1/github/" +
          repo.split("/").map(encodeURIComponent).join("/") +
          "/files?" +
          new URLSearchParams({ path, ref: revision }),
        { signal, credentials: "include", redirect: "error" },
      );
      if (!response.ok)
        throw Error("Preview unavailable (" + response.status + ")");
      const { data } = await response.json();
      if (
        data?.type !== "file" ||
        data.encoding !== "base64" ||
        typeof data.content !== "string" ||
        data.size > 512 * 1024 ||
        data.content.length > 750000
      )
        throw Error("Unsupported or oversized file");
      const bytes = Uint8Array.from(
        atob(data.content.replace(/\s/g, "")),
        (c) => c.charCodeAt(0),
      );
      if (bytes.includes(0)) throw Error("Binary file");
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    },
  });
  type Draft = { base: string; text: string; staged: boolean };
  const [drafts, setDrafts, draftsReady] = useFileState<Record<string, Draft>>(
    fileStateKey(repo, revision, "drafts"),
    {},
  );
  const draft = draftsReady ? drafts[path] : undefined;
  const dirty = !!draft && draft.base !== draft.text;
  const [generation, setGeneration] = useState(0);
  const changes = draftsReady
    ? Object.entries(drafts).filter(([, d]) => d.base !== d.text)
    : [];
  const staged = changes.filter(([, d]) => d.staged);
  const [message, setMessage] = useFileState<string>(
    fileStateKey(repo, revision, "commit-message"),
    "",
  );
  const [checking, setChecking] = useState(false);
  const [planStatus, setPlanStatus] = useState("");
  async function verifyBatch() {
    setChecking(true);
    setPlanStatus("");
    try {
      const plan = await prepareCommit(repo, revision, staged, message);
      setPlanStatus(
        "Verified " +
          plan.files.length +
          " files at " +
          plan.expectedHeadSha.slice(0, 8) +
          " · not published",
      );
    } catch (error) {
      setPlanStatus(
        error instanceof Error ? error.message : "Verification failed",
      );
    } finally {
      setChecking(false);
    }
  }
  function close(tab: string) {
    const next = tabs.filter((t) => t !== tab);
    setTabs(next);
    if (path === tab) onOpen(next.at(-1) ?? "");
  }
  return (
    <section className="w-full min-w-0 max-w-full overflow-hidden rounded-md border border-muted bg-background">
      <div
        className="flex min-w-0 max-w-full overflow-x-auto border-b border-muted bg-muted/30"
        aria-label="Open files"
      >
        {tabs.map((tab) => (
          <div
            key={tab}
            className={
              "flex shrink-0 items-center gap-1 border-r border-r-muted border-t-2 px-1.5 py-0.5 " +
              (tab === path
                ? "border-t-primary bg-background"
                : "border-t-transparent text-muted-foreground")
            }
          >
            <button
              title={tab}
              aria-current={tab === path ? "true" : undefined}
              className="!flex !min-h-0 !items-center !gap-1.5 !rounded-none !border-0 !bg-transparent !p-1 !text-xs !shadow-none"
              onClick={() => onOpen(tab)}
            >
              <FileCode size={14} />
              {tab.split("/").at(-1)}
              {draftsReady &&
                drafts[tab] &&
                drafts[tab].base !== drafts[tab].text && (
                  <span className="text-amber-400" aria-label="Modified">
                    ●
                  </span>
                )}
            </button>
            <button
              className="!min-h-0 !border-0 !bg-transparent !p-1 !shadow-none text-muted-foreground hover:text-foreground"
              aria-label={"Close " + tab}
              onClick={() => close(tab)}
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
      {path && (
        <div className="flex min-w-0 items-center gap-2 border-b border-muted px-2 py-1">
          <div
            className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto whitespace-nowrap text-xs text-muted-foreground"
            aria-label="File path"
          >
            {path.split("/").map((part, i, parts) => (
              <span key={i} className="flex shrink-0 items-center gap-1">
                {i > 0 && <ChevronRight size={12} />}
                <span
                  className={i === parts.length - 1 ? "text-foreground" : ""}
                >
                  {part}
                </span>
              </span>
            ))}
          </div>
          <button
            className="shrink-0 !min-h-0 !border-0 !bg-transparent !p-1 !shadow-none"
            aria-label="Copy file path"
            onClick={() =>
              void navigator.clipboard
                .writeText(path)
                .then(() => toast.success("Path copied"))
                .catch(() => toast.error("Clipboard unavailable"))
            }
          >
            <Copy size={14} />
          </button>
        </div>
      )}
      {changes.length > 0 && (
        <details className="border-b border-muted px-2 py-1 text-xs">
          <summary className="cursor-pointer py-1">
            Source control · {changes.length} modified · {staged.length} staged
          </summary>
          <div className="grid gap-1 py-2">
            {changes.map(([file, d]) => (
              <div key={file} className="flex min-w-0 items-center gap-2">
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate !border-0 !bg-transparent !p-1 text-left"
                  onClick={() => onOpen(file)}
                  title={file}
                >
                  {file}
                </button>
                <span className="text-amber-400">M</span>
                <button
                  type="button"
                  className="!p-1 !text-xs"
                  onClick={() =>
                    setDrafts((old) => ({
                      ...old,
                      [file]: { ...old[file], staged: !d.staged },
                    }))
                  }
                >
                  {d.staged ? "Unstage" : "Stage"}
                </button>
              </div>
            ))}
            <textarea
              aria-label="Commit message draft"
              placeholder="Commit message"
              className="w-full min-w-0 text-base"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
            <button
              type="button"
              disabled={!staged.length}
              onClick={() =>
                setMessage(
                  "chore: update " +
                    staged
                      .map(([file]) => file.split("/").at(-1))
                      .join(", ")
                      .slice(0, 140),
                )
              }
            >
              Suggest message
            </button>
            <p className="text-muted-foreground">
              Local batch only · remote commit not enabled
            </p>
          </div>
        </details>
      )}
      {staged.length > 0 && (
        <div className="grid gap-1 border-b border-muted p-2 text-xs">
          <button
            type="button"
            disabled={checking || !message.trim()}
            onClick={() => void verifyBatch()}
          >
            {checking ? "Checking remote base…" : "Verify staged batch"}
          </button>
          {planStatus && (
            <p role="status" className="break-words">
              {planStatus}
            </p>
          )}
        </div>
      )}
      {!path ? (
        <div className="grid min-h-48 place-content-center gap-2 text-center text-muted-foreground">
          <FileCode size={32} className="mx-auto" />
          <p className="text-sm">Open a file from Explorer</p>
        </div>
      ) : query.isPending ? (
        <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
          <LoaderCircle size={16} className="animate-spin" />
          Loading source…
        </div>
      ) : query.isError ? (
        <p role="alert" className="p-3">
          {query.error.message}
        </p>
      ) : draftsReady ? (
        <CodePreview
          key={path + ":" + generation}
          source={draft?.text ?? query.data}
          base={draft?.base ?? query.data}
          onEdit={(text) =>
            setDrafts((old) => ({
              ...old,
              [path]: {
                base: old[path]?.base ?? query.data,
                text,
                staged: false,
              },
            }))
          }
          path={path}
          scrollKey={fileStateKey(repo, revision, "scroll", path)}
        />
      ) : (
        <p className="p-2 text-xs">Restoring local drafts…</p>
      )}
      {path && (
        <div className="flex items-center gap-2 border-t px-2 py-1 text-xs text-muted-foreground">
          <LockKeyhole size={12} />
          {dirty ? "Modified" : "Local editor"}
          {dirty && (
            <button
              type="button"
              onClick={() =>
                setDrafts((old) => ({
                  ...old,
                  [path]: { ...old[path], staged: !old[path].staged },
                }))
              }
            >
              {draft.staged ? "Unstage" : "Stage"}
            </button>
          )}
          {dirty && (
            <button
              type="button"
              onClick={() => {
                if (!window.confirm("Discard local changes?")) return;
                setDrafts((old) => {
                  const next = { ...old };
                  delete next[path];
                  return next;
                });
                setGeneration((n) => n + 1);
              }}
            >
              Discard
            </button>
          )}
          <span className="flex-1" />
          {query.data !== undefined && (
            <span>{query.data.split("\n").length} lines</span>
          )}
          <span>UTF-8</span>
        </div>
      )}
    </section>
  );
}
