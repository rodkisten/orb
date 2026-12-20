import { AsyncLocalStorage } from "node:async_hooks";
import { createPulse, type PulseStage } from "../../../core/telemetry/pulse";
import {
  createWorkerPulseSink,
  type PulseEnvironment,
} from "../../../mcp/pulse-sink";

export type { PulseEnvironment } from "../../../mcp/pulse-sink";
export type PulseDataset = NonNullable<PulseEnvironment["ORB_PULSE"]>;

const environment = new AsyncLocalStorage<PulseEnvironment>();
const shared = createPulse((event) =>
  createWorkerPulseSink(environment.getStore() ?? {})(event),
);

export function withPulseTrace<T>(env: PulseEnvironment, run: () => T): T {
  return environment.run(env, () => shared.withTrace(run));
}

export function withPulseSpan<T>(run: () => T): T {
  return shared.withSpan(run);
}

export function pulse(
  stage: PulseStage,
  started: number,
  status: number | null,
  env?: PulseEnvironment,
  operation: string = stage,
): void {
  const record = () => shared.record(stage, started, status, operation);
  if (env) environment.run(env, record);
  else record();
}
