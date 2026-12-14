export const operationStates = [
  "queued",
  "running",
  "paused",
  "blocked",
  "succeeded",
  "failed",
  "cancelled",
] as const;

export type OperationState = (typeof operationStates)[number];

export type OperationControl = "none" | "pause" | "cancel";

const transitions: Record<OperationState, readonly OperationState[]> = {
  queued: ["running", "paused", "cancelled"],
  running: ["paused", "blocked", "succeeded", "failed", "cancelled"],
  paused: ["queued", "cancelled"],
  blocked: ["queued", "cancelled"],
  failed: ["queued"],
  succeeded: [],
  cancelled: [],
};

export function isOperationTerminal(state: OperationState): boolean {
  return ["succeeded", "failed", "cancelled"].includes(state);
}

export function assertOperationTransition(
  current: OperationState,
  next: OperationState,
): void {
  if (!transitions[current]?.includes(next)) {
    throw new Error("OPERATION_INVALID_TRANSITION");
  }
}

export function assertOperationIdentity(repository: string, id: string): void {
  if (
    !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(repository) ||
    repository.length > 200 ||
    !/^[a-z0-9_.:-]{1,128}$/i.test(id)
  ) {
    throw new Error("OPERATION_INVALID_IDENTITY");
  }
}

export function assertLeaseDuration(durationMs: number): void {
  if (
    !Number.isSafeInteger(durationMs) ||
    durationMs < 1000 ||
    durationMs > 600000
  ) {
    throw new Error("OPERATION_INVALID_LEASE");
  }
}
