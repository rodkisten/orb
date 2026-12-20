import { z } from "zod";
import { repository } from "./shared";

const path = z.string().min(1).max(512);
const hash = z.string().regex(/^[a-f0-9]{64}$/);

const identity = {
  repository,
  id: z.string().uuid(),
};

const explorer = {
  path: z.string().max(512).optional(),
};

export const worktreeSchemas = {
  create: z
    .object({
      repository,
      project: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/),
      branch: z.string().min(1).max(200),
      baseSha: z.string().regex(/^[a-f0-9]{40}$/),
      operationId: z.string().regex(/^[A-Za-z0-9_.-]{8,100}$/),
    })
    .strict(),

  list: z
    .object({
      repository,
    })
    .strict(),

  gc_plan: z.object({ repository }).strict(),
  pin: z.object(identity).strict(),
  unpin: z.object(identity).strict(),
  status: z.object(identity).strict(),

  tree: z
    .object({
      ...identity,
      ...explorer,
      depth: z.number().int().min(1).max(12).optional(),
      limit: z.number().int().min(1).max(2000).optional(),
    })
    .strict(),

  search: z
    .object({
      ...identity,
      ...explorer,
      query: z.string().min(1).max(512),
      caseSensitive: z.boolean().optional(),
      limit: z.number().int().min(1).max(200).optional(),
      context: z.number().int().min(0).max(5).optional(),
    })
    .strict(),

  read: z
    .object({
      ...identity,
      path,
      startLine: z.number().int().min(1).optional(),
      lineCount: z.number().int().min(1).max(500).optional(),
    })
    .strict(),

  write: z
    .object({
      ...identity,
      path,
      content: z.string().max(262144),
      expectedHash: hash.nullable(),
    })
    .strict(),

  patch: z
    .object({
      ...identity,
      path,
      expectedHash: hash,
      replacements: z
        .array(
          z
            .object({
              search: z.string().min(1).max(65536),
              replace: z.string().max(65536),
            })
            .strict(),
        )
        .min(1)
        .max(50),
    })
    .strict(),

  mkdir: z
    .object({
      ...identity,
      path,
    })
    .strict(),

  move: z
    .object({
      ...identity,
      path,
      destination: path,
      expectedHash: hash,
    })
    .strict(),

  delete: z
    .object({
      ...identity,
      path,
      expectedHash: hash,
    })
    .strict(),

  run: z
    .object({
      ...identity,
      fingerprint: hash,
      recipe: z.enum([
        "typecheck",
        "oxlint",
        "oxfmt",
        "oxfmt-write",
        "rust-check",
        "rust-format-check",
        "go-check",
        "python-check",
      ]),
    })
    .strict(),
  reconcile: z
    .object({
      ...identity,
      fingerprint: hash,
      remoteSha: z.string().regex(/^[a-f0-9]{40}$/),
      operationId: z.string().regex(/^[A-Za-z0-9_.-]{8,100}$/),
    })
    .strict(),
  diff: z.object(identity).strict(),
  snapshot: z.object(identity).strict(),
  discard: z.object(identity).strict(),
};

export type WorktreeOperation = keyof typeof worktreeSchemas;
