import { useEffect, useRef } from "react";
import {
  fileStateKey,
  useFileState,
  readScroll,
  saveScroll,
} from "./file-persistence";
import { useQuery } from "@tanstack/react-query";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { yaml } from "@codemirror/lang-yaml";
import { oneDark } from "@codemirror/theme-one-dark";
import { X, FileCode } from "lucide-react";
const darker = EditorView.theme(
  {
    "&": {
      backgroundColor: "#212121",
      color: "#eeffff",
      fontSize: "16px",
      height: "420px",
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
function CodePreview({
  source,
  path,
  scrollKey,
}: {
  source: string;
  path: string;
  scrollKey: string;
}) {
  const host = useRef<HTMLDivElement>(null);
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
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          ...(/\.ya?ml$/i.test(path) ? [yaml()] : []),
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
  }, [source, path, scrollKey]);
  return (
    <div
      ref={host}
      className="min-w-0 overflow-hidden"
      aria-label="Read-only source preview"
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
  function close(tab: string) {
    const next = tabs.filter((t) => t !== tab);
    setTabs(next);
    if (path === tab) onOpen(next.at(-1) ?? "");
  }
  return (
    <section className="min-w-0 rounded-md border overflow-hidden">
      <div className="flex overflow-x-auto border-b">
        {tabs.map((tab) => (
          <div
            key={tab}
            className={
              "flex shrink-0 items-center gap-1 border-r px-2 py-1 " +
              (tab === path ? "bg-muted" : "")
            }
          >
            <button
              title={tab}
              className="flex items-center gap-1 text-xs"
              onClick={() => onOpen(tab)}
            >
              <FileCode size={14} />
              {tab.split("/").at(-1)}
            </button>
            <button aria-label={"Close " + tab} onClick={() => close(tab)}>
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
      <div className="break-all px-2 py-1 text-xs">
        {path.split("/").join(" / ")} · Read-only
      </div>
      {!path ? (
        <p className="p-3">Select a file</p>
      ) : query.isPending ? (
        <p className="p-3">Loading source…</p>
      ) : query.isError ? (
        <p role="alert" className="p-3">
          {query.error.message}
        </p>
      ) : (
        <CodePreview
          source={query.data}
          path={path}
          scrollKey={fileStateKey(repo, revision, "scroll", path)}
        />
      )}
    </section>
  );
}
