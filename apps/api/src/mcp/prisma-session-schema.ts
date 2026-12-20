import { z } from "zod";

export const sessionId = z.string().uuid();

export const snapshotVersion = z
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER);

export const historyIndex = z.number().int().min(0).max(9999);

const target = {
  ref: z.string().regex(/^e[1-9][0-9]{0,2}$/),
  token: z.string().uuid(),
};

const navigationUrl = z
  .string()
  .url()
  .max(4096)
  .refine((value) => {
    const url = new URL(value);

    return (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  }, "Unsupported navigation URL");

export const sessionAction = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("navigate"),
      url: navigationUrl,
    })
    .strict(),

  z
    .object({
      action: z.literal("scroll"),
      deltaY: z.number().int().min(-4096).max(4096),
    })
    .strict(),

  z
    .object({
      action: z.literal("activate"),
    })
    .strict(),

  z
    .object({
      action: z.literal("wait"),
      ms: z.number().int().min(0).max(10000),
    })
    .strict(),

  z
    .object({
      action: z.literal("click"),
      ...target,
    })
    .strict(),

  z
    .object({
      action: z.literal("fill"),
      ...target,
      value: z.string().max(8192),
    })
    .strict(),
]);

export type SessionAction = z.infer<typeof sessionAction>;

// Actions allowed inside a bounded batch. Element-targeted click/fill are
// excluded: they require a fresh snapshot and token, so they stay single-step.
const batchStep = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("navigate"),
      url: navigationUrl,
    })
    .strict(),

  z
    .object({
      action: z.literal("wait"),
      ms: z.number().int().min(0).max(10000),
    })
    .strict(),

  z
    .object({
      action: z.literal("scroll"),
      deltaY: z.number().int().min(-4096).max(4096),
    })
    .strict(),

  z
    .object({
      action: z.literal("activate"),
    })
    .strict(),

  z
    .object({
      action: z.literal("snapshot"),
    })
    .strict(),
]);

export const sessionBatch = z
  .object({
    sessionId,
    steps: z.array(batchStep).min(1).max(32),
  })
  .strict();

export type SessionBatch = z.infer<typeof sessionBatch>;
