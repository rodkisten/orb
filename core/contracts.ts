import { repositoryInScope } from "../packages/runner-core/src/repository-policy.mjs";
import { compactValue } from "./efficiency/trim.ts";

/** Minimal runtime-independent repository authorization configuration. */
export interface RepositoryPolicy {
  ORB_CI_REPOSITORIES?: string;
}

export function repositoryAllowed(
  env: RepositoryPolicy,
  repo: string,
): boolean {
  return repositoryInScope(repo, (env.ORB_CI_REPOSITORIES ?? "").split(","));
}
export function reply(value: unknown, isError = false) {
  return {
    isError,
    content: [{ type: "text" as const, text: JSON.stringify(value) }],
  };
}

/**
 * Like `reply`, but structurally compacts large payloads so a single response
 * cannot dominate the model's context. Small responses are unchanged.
 *
 * Truncation is explicit: oversized arrays gain a trailing `__truncated` entry
 * and long strings are clipped with a marker, so consumers can detect data loss.
 * The payload stays valid JSON (unlike `trimSmart`, which operates on raw text).
 */
export function replyCompact(
  value: unknown,
  isError = false,
  maxTokens = 4000,
) {
  return {
    isError,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(compactValue(value, maxTokens)),
      },
    ],
  };
}
