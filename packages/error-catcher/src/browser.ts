import { createErrorCatcher, type ErrorCatcherOptions } from './index.ts';

let installed: ReturnType<typeof createErrorCatcher> | undefined;
export function installBrowserErrorCatcher(options: ErrorCatcherOptions) {
  return (installed ??= createErrorCatcher(options));
}
