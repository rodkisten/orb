export const deliveryTransitions = {
  queued: ["publishing", "canceled"],
  publishing: ["published", "failed"],
  published: ["ci_pending", "succeeded", "failed"],
  ci_pending: ["ci_running", "ci_succeeded", "failed"],
  ci_running: ["ci_succeeded", "failed"],
  ci_succeeded: ["deploy_pending", "succeeded"],
  deploy_pending: ["deploy_running", "failed"],
  deploy_running: ["verifying", "failed"],
  verifying: ["succeeded", "failed"],
  succeeded: [],
  failed: [],
  canceled: [],
} as const;

export type DeliveryState = keyof typeof deliveryTransitions;

export function isDeliveryState(value: unknown): value is DeliveryState {
  return typeof value === "string" && Object.hasOwn(deliveryTransitions, value);
}

export function isDeliveryTerminal(state: DeliveryState): boolean {
  return deliveryTransitions[state].length === 0;
}

export function assertDeliveryTransition(
  from: DeliveryState,
  to: DeliveryState,
): void {
  const allowed: readonly DeliveryState[] = deliveryTransitions[from];
  if (!allowed.includes(to)) {
    throw new Error("DELIVERY_INVALID_TRANSITION");
  }
}
