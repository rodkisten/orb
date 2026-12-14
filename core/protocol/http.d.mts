import type { IncomingMessage, ServerResponse } from "node:http";

import type { OrbResult } from "./result.mjs";

export const PROTOCOL_HEADER: "x-orb-protocol";

export function negotiateProtocol(
  headers?: Record<string, unknown>,
): "legacy" | "v1" | "unsupported";

export function adaptHttpResponse(input: {
  statusCode: number;
  payload: unknown;
  requestId: string;
  traceId: string;
  durationMs?: number;
  method?: string;
  pathname?: string;
}): OrbResult;

export function createProtocolReply(
  req: IncomingMessage,
  res: ServerResponse,
  options?: {
    requestId?: string;
    traceId?: string;
    now?: () => number;
  },
): (statusCode: number, payload: unknown) => void;
