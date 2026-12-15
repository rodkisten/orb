import { createHash } from "node:crypto";
import { validatePatch } from "./patch-validation.mjs";
import { MAX_PATCH_BYTES } from "./patch-artifact.mjs";

export function createSessionTransport(checkpoint) {
  if (!Buffer.isBuffer(checkpoint))
    throw new Error("Invalid session checkpoint");

  if (checkpoint.length > MAX_PATCH_BYTES)
    throw new Error("Session checkpoint limit exceeded");

  const payload = Buffer.from(checkpoint);

  return {
    payload,
    sha256: createHash("sha256").update(payload).digest("hex"),
  };
}

export function sessionRuntimeArguments(plan, transport) {
  if (plan.task !== "dev-exec-patch")
    throw new Error("Invalid session execution plan");

  if (!/^[a-f0-9]{64}$/.test(transport?.sha256 ?? ""))
    throw new Error("Invalid session transport checksum");

  return [
    "node",
    "/opt/orb-tools/dev-session-exec.mjs",
    plan.sha,
    transport.sha256,
    ...plan.argv,
  ];
}

export function createSessionCapture({
  onOverflow = () => {},
  maxBytes = MAX_PATCH_BYTES,
} = {}) {
  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > MAX_PATCH_BYTES
  )
    throw new Error("Invalid session capture limit");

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

    async finalize() {
      if (overflow) throw new Error("Session checkpoint limit exceeded");

      const payload = Buffer.concat(chunks);

      await validatePatch(payload);

      return createSessionTransport(payload);
    },
  };
}
