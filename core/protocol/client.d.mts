import type { OrbResult } from "./result.mjs";

export interface DecodedServicePayload {
  protocol: "legacy" | "v1";
  data: unknown;
  result: OrbResult | null;
}

export interface JobSnapshot {
  id: string;
  source: string;
  state: string;
  sha?: unknown;
  exitCode?: number | null;
  cleanupConfirmed?: boolean;
}

export function decodeServicePayload(
  payload: unknown,
  version?: string | null,
): DecodedServicePayload;

export function readServicePayload(
  response: Response,
): Promise<DecodedServicePayload>;

export function adaptJobSnapshot(
  snapshot: JobSnapshot,
  traceId: string,
): OrbResult<JobSnapshot>;

export function formatProtocolSummary(result: OrbResult): string;
