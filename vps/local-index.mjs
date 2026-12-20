import ts from "typescript";
import { createFileIndex } from "../packages/runner-core/src/file-index.mjs";
import { createGitCheckout } from "../packages/runner-core/src/git-checkout.mjs";

export function createLocalIndex({ allowedRepositories, token }) {
  return createFileIndex({
    allowedRepositories,
    ts,
    maxEntries: 2,
    ttlMs: 300000,
    checkout: async (input) => {
      const credential = await token();
      return createGitCheckout({ allowedRepositories, token: credential })(
        input,
      );
    },
  });
}
