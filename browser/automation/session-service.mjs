import { createSessionDaemon } from './session-daemon.mjs';
import { createSessionDispatcher } from './session-dispatch.mjs';
import { createMemoryDispatcher } from './session-memory-dispatch.mjs';
import { openSessionMemory } from './session-memory.mjs';
import { startSessionServer } from './session-server.mjs';

export const DEFAULT_SESSION_SOCKET = '/tmp/orbrowser/prisma/sessions.sock';

export const DEFAULT_MEMORY_PATH = '/data/artifacts/prisma/dom-memory.sqlite';

export async function startSessionService({
  context,
  path = DEFAULT_SESSION_SOCKET,
  daemonOptions = {},
  serverOptions = {},
  memoryPath = null,
  execute,
}) {
  const daemon = createSessionDaemon({
    ...daemonOptions,
    context,
  });

  let server;
  let memory;
  let dispatcher;

  try {
    if (memoryPath !== null) {
      memory = openSessionMemory(memoryPath);

      dispatcher = createMemoryDispatcher(daemon, memory, execute);
    }

    server = await startSessionServer({
      ...serverOptions,
      path,
      dispatch: dispatcher?.dispatch ?? createSessionDispatcher(daemon, execute),
    });
  } catch (error) {
    await daemon.stop();
    await dispatcher?.close();
    memory?.close();
    throw error;
  }

  let shutdown;

  return {
    path,
    daemon,

    close() {
      shutdown ??= server
        .close()
        .finally(() => daemon.stop())
        .finally(() => dispatcher?.close())
        .finally(() => memory?.close());

      return shutdown;
    },
  };
}
