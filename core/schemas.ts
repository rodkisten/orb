import { z } from "zod";

export const repository = z
  .string()
  .regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/);
export const runId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const page = z.number().int().min(1).max(1000).default(1);
export const limit = z.number().int().min(1).max(30).default(10);
export const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};
export const writeAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
};
export const environmentName = z
  .string()
  .min(1)
  .max(255)
  .refine((v) => v !== "." && v !== ".." && !/[\x00-\x1f]/.test(v));
export const variableName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,254}$/);
