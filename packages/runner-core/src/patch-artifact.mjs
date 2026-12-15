import { persistArtifact } from "./artifact-store.mjs";

export const MAX_PATCH_BYTES = 8 * 1024 * 1024;

export async function persistPatch({
  root,
  jobId,
  repository,
  baseSha,
  stream,
  maxBytes = MAX_PATCH_BYTES,
}) {
  return persistArtifact({
    root,
    jobId,
    repository,
    baseSha,
    stream,
    maxBytes,
    kind: "git-patch",
  });
}
