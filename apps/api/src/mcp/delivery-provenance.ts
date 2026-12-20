import { z } from "zod";

const positiveId = z.number().int().positive().safe();
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const repository = z
  .string()
  .regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/);

const workflow = z
  .string()
  .max(230)
  .regex(/^[A-Za-z0-9_.-]+\.ya?ml$/);

const identity = z
  .object({
    runId: positiveId,
    attempt: positiveId,
  })
  .strict();

export const provenanceTargetSchema = z
  .object({
    repository,
    sha,
    branch: z.string().min(1).max(255),
    ci: identity.extend({
      workflowId: positiveId,
    }),
    deploy: identity.extend({
      workflow,
    }),
  })
  .strict();

export const provenanceSchema = provenanceTargetSchema
  .extend({ version: z.literal(1) })
  .strict();

export type ProvenanceTarget = z.infer<typeof provenanceTargetSchema>;

const artifactSchema = z.object({
  id: positiveId,
  name: z.string().max(255),
  expired: z.boolean(),
  size_in_bytes: z.number().int().positive().safe(),
  digest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  workflow_run: z.object({
    id: positiveId,
  }),
});

const inventorySchema = z.object({
  total_count: z.number().int().nonnegative(),
  artifacts: z.array(z.unknown()).max(100),
});

export const MAX_PROVENANCE_ARCHIVE_BYTES = 1024 * 1024;
export const MAX_PROVENANCE_JSON_BYTES = 16 * 1024;

export function verifyProvenance(input: ProvenanceTarget, payload: unknown) {
  const target = provenanceTargetSchema.parse(input);
  const parsed = provenanceSchema.safeParse(payload);

  if (!parsed.success) {
    return {
      confirmed: false,
      reason: "PROVENANCE_INVALID",
    } as const;
  }

  const proof = parsed.data;

  if (
    proof.repository.toLowerCase() !== target.repository.toLowerCase() ||
    proof.sha !== target.sha ||
    proof.branch !== target.branch ||
    proof.ci.workflowId !== target.ci.workflowId ||
    proof.ci.runId !== target.ci.runId ||
    proof.ci.attempt !== target.ci.attempt ||
    proof.deploy.workflow !== target.deploy.workflow ||
    proof.deploy.runId !== target.deploy.runId ||
    proof.deploy.attempt !== target.deploy.attempt
  ) {
    return {
      confirmed: false,
      reason: "PROVENANCE_IDENTITY_MISMATCH",
    } as const;
  }

  return {
    confirmed: true,
    evidence: proof,
  } as const;
}

export function selectProvenanceArtifact(
  input: ProvenanceTarget,
  expectedName: string,
  payload: unknown,
) {
  const target = provenanceTargetSchema.parse(input);
  const inventory = inventorySchema.safeParse(payload);

  if (
    !inventory.success ||
    inventory.data.total_count !== inventory.data.artifacts.length
  ) {
    return {
      confirmed: false,
      reason: "PROVENANCE_INCOMPLETE_INVENTORY",
    } as const;
  }

  const matches = inventory.data.artifacts.filter(
    (artifact) =>
      typeof artifact === "object" &&
      artifact !== null &&
      "name" in artifact &&
      artifact.name === expectedName,
  );

  if (matches.length !== 1) {
    return {
      confirmed: false,
      reason:
        matches.length === 0 ? "PROVENANCE_NOT_FOUND" : "PROVENANCE_AMBIGUOUS",
    } as const;
  }

  const parsed = artifactSchema.safeParse(matches[0]);

  if (!parsed.success) {
    return {
      confirmed: false,
      reason: "PROVENANCE_INVALID_ARTIFACT",
    } as const;
  }

  const artifact = parsed.data;

  if (
    artifact.expired ||
    artifact.workflow_run.id !== target.deploy.runId ||
    artifact.size_in_bytes > MAX_PROVENANCE_ARCHIVE_BYTES
  ) {
    return {
      confirmed: false,
      reason: "PROVENANCE_ARTIFACT_REJECTED",
    } as const;
  }

  return {
    confirmed: true,
    artifact: {
      id: artifact.id,
      digest: artifact.digest,
      size: artifact.size_in_bytes,
      name: artifact.name,
    },
  } as const;
}

export async function verifyProvenanceArchive(
  bytes: Uint8Array,
  expectedDigest: string,
) {
  if (
    bytes.byteLength === 0 ||
    bytes.byteLength > MAX_PROVENANCE_ARCHIVE_BYTES ||
    !/^sha256:[a-f0-9]{64}$/.test(expectedDigest)
  ) {
    return false;
  }

  const buffer = new Uint8Array(bytes).buffer;
  const hash = await crypto.subtle.digest("SHA-256", buffer);

  const actual =
    "sha256:" +
    Array.from(new Uint8Array(hash))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");

  return actual === expectedDigest;
}

export function decodeProvenance(input: ProvenanceTarget, bytes: Uint8Array) {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_PROVENANCE_JSON_BYTES) {
    return {
      confirmed: false,
      reason: "PROVENANCE_SIZE_REJECTED",
    } as const;
  }

  try {
    const text = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: false,
    }).decode(bytes);

    return verifyProvenance(input, JSON.parse(text));
  } catch {
    return {
      confirmed: false,
      reason: "PROVENANCE_DECODE_FAILED",
    } as const;
  }
}
