import { createErrorCatcher, type ErrorCatcherOptions } from "./index";

const installed = new WeakMap<Window, () => void>();

export function installBrowserErrorCatcher(options: ErrorCatcherOptions, target: Window = window) {
  const existing = installed.get(target);
  if (existing) return existing;
  const catcher = createErrorCatcher(options);
  const onError = (event: Event) => {
    void catcher.capture(event instanceof ErrorEvent ? event.error : new Error("Resource load failure"));
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    void catcher.capture(event.reason);
  };
  target.addEventListener("error", onError, true);
  target.addEventListener("unhandledrejection", onRejection);
  const dispose = () => {
    target.removeEventListener("error", onError, true);
    target.removeEventListener("unhandledrejection", onRejection);
    if (installed.get(target) === dispose) installed.delete(target);
  };
  installed.set(target, dispose);
  return dispose;
}
