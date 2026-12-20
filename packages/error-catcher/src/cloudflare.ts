import { workerCodePath } from "./debug-id.ts";

/** Validate the destination and project without allowing arbitrary telemetry endpoints. */
export function workerDsn(
  value: string | undefined,
  project: number,
): string | undefined {
  if (!Number.isSafeInteger(project) || project <= 0) return undefined;
  try {
    const dsn = new URL(value ?? "");
    if (
      dsn.origin === "https://errors.migos.club" &&
      dsn.pathname === "/" + project &&
      /^[a-z0-9_-]+$/i.test(dsn.username) &&
      !dsn.password &&
      !dsn.search &&
      !dsn.hash
    )
      return value;
  } catch {
    // Invalid configuration disables telemetry.
  }
  return undefined;
}

export function workerRelease(value?: string): string | undefined {
  return value && /^[a-f0-9]{40}$/i.test(value) ? value : undefined;
}

export interface WorkerFrame {
  filename?: string;
  abs_path?: string;
  function?: string;
  lineno?: number;
  colno?: number;
  in_app?: boolean;
}

export function safeWorkerFrame(frame: WorkerFrame): WorkerFrame {
  return {
    filename: workerCodePath(frame.filename),
    abs_path: workerCodePath(frame.abs_path),
    function:
      frame.function && /^[a-zA-Z_$][a-zA-Z0-9_$.]{0,79}$/.test(frame.function)
        ? frame.function
        : undefined,
    lineno: frame.lineno,
    colno: frame.colno,
    in_app: frame.in_app,
  };
}
