import ts from 'typescript';
import { createFileIndex } from '@orb/runner-core/file-index';
import { createGitCheckout } from '@orb/runner-core/git-checkout';

export function createLocalIndex({ allowedRepositories, token }) {
  return createFileIndex({
    allowedRepositories,
    ts,
    maxEntries: 2,
    ttlMs: 300000,
    checkout: async (input) => {
      const credential = await token();
      return createGitCheckout({ allowedRepositories, token: credential })(input);
    },
  });
}
