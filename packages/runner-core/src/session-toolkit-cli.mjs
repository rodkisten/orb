import {
  readWorkspaceFile,
  editWorkspaceFile,
  writeWorkspaceFile,
  listWorkspaceDirectory,
  searchWorkspace,
} from "./session-toolkit.mjs";
import { generatePatch } from "./patch-generator.mjs";

export async function runToolkit(root, operation, input) {
  switch (operation) {
    case "read":
      return readWorkspaceFile(root, input.path, input.start, input.count);
    case "edit":
      return editWorkspaceFile(root, input.path, input);
    case "write":
      return writeWorkspaceFile(root, input.path, input);
    case "tree":
      return listWorkspaceDirectory(root, input.path ?? ".");
    case "search":
      return searchWorkspace(root, input.query, input);
    case "diff": {
      const patch = await generatePatch({ cwd: root, baseSha: input.baseSha });
      const offset = input.offset ?? 0;
      const limit = input.limit ?? 8192;
      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset > patch.length ||
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 16384
      )
        throw new Error("Invalid diff range");
      const page = patch.subarray(offset, offset + limit);
      return {
        bytes: patch.length,
        offset,
        nextOffset: offset + page.length,
        encoding: "base64",
        data: page.toString("base64"),
        hasMore: offset + page.length < patch.length,
      };
    }
    default:
      throw new Error("Unknown toolkit operation");
  }
}

if (
  process.argv[1] &&
  import.meta.url === new URL("file://" + process.argv[1]).href
) {
  try {
    const [operation, json] = process.argv.slice(2);
    const result = await runToolkit(
      process.cwd(),
      operation,
      JSON.parse(json ?? "{}"),
    );
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(JSON.stringify({ error: error.message }));
    process.exitCode = 1;
  }
}
