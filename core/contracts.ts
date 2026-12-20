import { repositoryInScope } from '../packages/runner-core/src/repository-policy.mjs';

/** Minimal runtime-independent repository authorization configuration. */
export interface RepositoryPolicy {
  ORB_CI_REPOSITORIES?: string;
}

export function repositoryAllowed(env: RepositoryPolicy, repo: string): boolean {
  return repositoryInScope(repo, (env.ORB_CI_REPOSITORIES ?? '').split(','));
}
export function reply(value: unknown, isError = false) {
  return {
    isError,
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
  };
}

export function replyCompact(value: unknown, isError = false) {
  return {
    isError,
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
  };
}
