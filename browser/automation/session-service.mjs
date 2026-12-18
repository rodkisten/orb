import { createSessionDaemon } from './session-daemon.mjs';

import { createSessionDispatcher } from './session-dispatch.mjs';

import { startSessionServer } from './session-server.mjs';

export const DEFAULT_SESSION_SOCKET = '/tmp/orbrowser/prisma/sessions.sock';

export async function startSessionService({
  context,
  path = DEFAULT_SESSION_SOCKET,
  daemonOptions = {},
  serverOptions = {},
  execute,
}) {
  const daemon = createSessionDaemon({
    ...daemonOptions,
    context,
  });

  let server;

  try {
    server = await startSessionServer({
      ...serverOptions,
      path,
      dispatch: createSessionDispatcher(daemon, execute),
    });
  } catch (error) {
    await daemon.stop();
    throw error;
  }

  let shutdown;

  return {
    path,
    daemon,

    close() {
      shutdown ??= server.close().finally(() => daemon.stop());

      return shutdown;
    },
  };
}
