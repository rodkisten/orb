import { useMemo } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  MarkerType,
  type Node,
  type Edge,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
export type GraphFile = {
  target: string;
  score: number;
  confirmed: boolean;
  evidence: unknown[];
};
const colors: Record<string, string> = {
  import: "#60a5fa",
  dependent: "#a78bfa",
  test: "#22c55e",
  convention: "#f59e0b",
  co_change: "#94a3b8",
};
export function FileRelationshipGraph({
  path,
  files,
  onSelect,
}: {
  path: string;
  files: GraphFile[];
  onSelect: (path: string) => void;
}) {
  const model = useMemo(() => {
    const nodes: Node[] = [
      {
        id: "root",
        position: { x: 0, y: 0 },
        data: { label: path },
        style: { width: 220, borderColor: "#a78bfa" },
      },
    ];
    const edges: Edge[] = [];
    const visible = files.filter((file) => file.target !== path).slice(0, 60);
    visible.forEach((file, i) => {
      const kinds = [
        ...new Set(
          file.evidence.flatMap((item) =>
            typeof item === "object" &&
            item !== null &&
            "kind" in item &&
            typeof item.kind === "string"
              ? [item.kind]
              : [],
          ),
        ),
      ];
      const id = "file:" + file.target;
      const side = kinds.includes("import") ? 1 : -1;
      const row = visible
        .slice(0, i)
        .filter(
          (other) =>
            other.evidence.some(
              (item) =>
                typeof item === "object" &&
                item !== null &&
                "kind" in item &&
                item.kind === "import",
            ) ===
            (side === 1),
        ).length;
      nodes.push({
        id,
        position: { x: side * 310, y: row * 76 },
        data: { label: file.target + " · " + file.score },
        style: {
          width: 240,
          fontSize: 11,
          borderColor: colors[kinds[0]] ?? "#94a3b8",
        },
      });
      for (const kind of kinds.length ? kinds : ["unknown"]) {
        const directed =
          kind === "import" || kind === "dependent" || kind === "test";
        edges.push({
          id: id + ":" + kind,
          source: kind === "import" ? "root" : id,
          target: kind === "import" ? id : "root",
          label: kind,
          style: {
            stroke: colors[kind] ?? "#94a3b8",
            strokeDasharray: directed ? undefined : "5 4",
          },
          markerEnd: directed ? { type: MarkerType.ArrowClosed } : undefined,
        });
      }
    });
    return { nodes, edges };
  }, [path, files]);
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-3 text-xs">
        {Object.entries(colors).map(([kind, color]) => (
          <span key={kind} style={{ color }}>
            ● {kind}
          </span>
        ))}
      </div>
      <div className="h-[420px] rounded-md border overflow-hidden">
        <ReactFlow
          nodes={model.nodes}
          edges={model.edges}
          fitView
          nodesDraggable={false}
          nodesConnectable={false}
          onNodeClick={(_, node) => {
            if (node.id.startsWith("file:")) onSelect(node.id.slice(5));
          }}
        >
          <Background />
          <Controls />
        </ReactFlow>
      </div>
      <p className="text-xs">
        Up to 60 ranked relationships. Edges summarize evidence; indirect
        relationships are not direct imports. Select a file to explore it.
      </p>
    </div>
  );
}
