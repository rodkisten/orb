import { API } from "typescript/sync";
import * as ast from "typescript/ast";
import { resolve } from "node:path";

/** Run synchronous AST analysis while the remote source file is retained. */
export function withSourceFile(path, source, analyze) {
  const api = new API();
  try {
    const lease = api.createSourceFile(resolve(path), source);
    try {
      const result = analyze(ast, lease.sourceFile);
      if (result && typeof result.then === "function") {
        throw new Error("AST analysis must be synchronous");
      }
      return result;
    } finally {
      lease.dispose();
    }
  } finally {
    api.close();
  }
}
