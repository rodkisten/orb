import * as Sentry from "@sentry/browser";

export interface ErrorCatcherOptions {
  dsn: string;
  environment?: string;
  release?: string;
}

export function validateDsn(value: string) {
  const dsn = new URL(value);
  if (
    dsn.protocol !== "https:" ||
    dsn.hostname !== "errors.migos.club" ||
    !/^\/\d+$/.test(dsn.pathname) ||
    !dsn.username ||
    dsn.password
  )
    throw new Error("Invalid Rustrak DSN");
}

export function createErrorCatcher(options: ErrorCatcherOptions) {
  validateDsn(options.dsn);
  Sentry.init({
    ...options,
    sendDefaultPii: false,
    tracesSampleRate: 0,
    integrations: (defaults) =>
      defaults.filter((i) =>
        ["GlobalHandlers", "InboundFilters", "Dedupe", "LinkedErrors"].includes(
          i.name,
        ),
      ),
    beforeSend(event) {
      delete event.request;
      delete event.user;
      delete event.extra;
      delete event.contexts;
      delete event.breadcrumbs;
      delete event.message;
      for (const exception of event.exception?.values ?? []) {
        exception.value = "Captured exception";
        for (const frame of exception.stacktrace?.frames ?? []) {
          delete frame.vars;
          if (frame.filename) frame.filename = frame.filename.split(/[?#]/)[0];
        }
      }
      return event;
    },
  });
  return { capture: (error: unknown) => Sentry.captureException(error) };
}
