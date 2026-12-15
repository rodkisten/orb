import { validatePatch } from "./patch-validation.mjs";
import { Readable } from "node:stream";
import { MAX_PATCH_BYTES, persistPatch } from "./patch-artifact.mjs";

export function createPatchCapture({
  maxBytes = MAX_PATCH_BYTES,
  onOverflow = () => {},
} = {}) {
  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > MAX_PATCH_BYTES
  )
    throw new Error("Invalid patch limit");

  let bytes = 0;
  let overflow = false;
  const chunks = [];

  return {
    append(chunk) {
      if (overflow) return;

      bytes += chunk.length;

      if (bytes > maxBytes) {
        overflow = true;
        chunks.length = 0;
        onOverflow();
        return;
      }

      chunks.push(Buffer.from(chunk));
    },

    get overflow() {
      return overflow;
    },

    async publish({ root, jobId, repository, baseSha }) {
      if (overflow) throw new Error("Patch limit exceeded");

      const payload = Buffer.concat(chunks);
      await validatePatch(payload);

      return persistPatch({
        root,
        jobId,
        repository,
        baseSha,
        maxBytes,
        stream: Readable.from([payload]),
      });
    },
  };
}
