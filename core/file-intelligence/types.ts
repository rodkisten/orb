export type EdgeKind = "import" | "type_only" | "reexport" | "dynamic_import";

export interface CodeLocation {
  line: number;
  endLine: number;
  snippet?: string;
}

export interface FileEdge {
  path: string;
  distance: number;
  kind: EdgeKind;
  symbols: string[];
  locations: CodeLocation[];
}

export interface StaticIndexPayload {
  sha: string;
  path: string;
  cached?: boolean;
  dependencies: FileEdge[];
  dependents: FileEdge[];
  tests: string[];
  warnings: string[];
}

