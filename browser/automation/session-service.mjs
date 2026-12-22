import { ProtocolError, validateRequest } from './session-protocol.mjs';
import { createAsyncRegistry } from './async-registry.mjs';
import { createNetworkInspector } from './network-inspector-registry.mjs';
import { createSessionDaemon } from './session-daemon.mjs';
import { createSessionDispatcher } from './session-dispatch.mjs';
import { createMemoryDispatcher } from './session-memory-dispatch.mjs';
import { openSessionMemory } from './session-memory.mjs';
import { startSessionServer } from './session-server.mjs';
import { createMosaicoListDomain } from './session-mosaico-domain.mjs';
import { createMosaicoCaptureDomain } from './session-mosaico-capture-domain.mjs';

export const DEFAULT_SESSION_SOCKET = '/tmp/orbrowser/prisma/sessions.sock';

export const DEFAULT_MEMORY_PATH = '/data/artifacts/prisma/dom-memory.sqlite';

export async function startSessionService({
  context,
  path = DEFAULT_SESSION_SOCKET,
  daemonOptions = {},
  serverOptions = {},
  memoryPath = null,
  registryPath = null,
  inspectorOptions = {},
  mosaicoAuthorization = null,
  execute,
}) {
  const daemon = createSessionDaemon({
    ...daemonOptions,
    context,
  });

  let registry;
  const inspector = createNetworkInspector({
    ...inspectorOptions,
    // Bind captures to a session's CDP tab id. The daemon resolves and caches
    // it, so callers address captures by sessionId instead of a raw tab id.
    resolveTabId: (sessionId) => daemon.tabId(sessionId),
    onContract: (contract) => registry?.observe(contract),
  });
  function requireRegistry() {
    if (!registry) throw new ProtocolError('SERVICE_UNAVAILABLE', 'Contract registry unavailable');
    return registry;
  }
  let server;
  let memory;
  let dispatcher;
  let mosaicoDomain;
  let captureDomain;

  try {
    if (registryPath !== null) {
      registry = createAsyncRegistry(registryPath, { domPath: ':memory:' });
    }
    if (registry && mosaicoAuthorization) {
      mosaicoDomain = createMosaicoListDomain({
        daemon,
        registry,
        authorize: mosaicoAuthorization,
      });
    }
    if (registry && mosaicoAuthorization?.capture) {
      captureDomain = createMosaicoCaptureDomain({
        daemon,
        registry,
        authorize: mosaicoAuthorization,
      });
    }
    if (memoryPath !== null) {
      memory = openSessionMemory(memoryPath);

      dispatcher = createMemoryDispatcher(daemon, memory, execute);
    }

    server = await startSessionServer({
      ...serverOptions,
      path,
      dispatch: async (request, { signal } = {}) => {
        const { operation, params } = validateRequest(request);
        switch (operation) {
          case 'health':
            return {
              ...daemon.health(),
              networkInspector: true,
              mosaicoListDomain: Boolean(mosaicoDomain),
              mosaicoCaptureDomain: Boolean(captureDomain),
              mosaicoListEnvironment: mosaicoAuthorization?.environment ?? null,
              networkCaptures: inspector.activeCount(),
              ...(registry
                ? { contractRegistry: await registry.summary(), registryHealth: registry.health() }
                : {}),
            };
          case 'mosaico.list.identity':
          case 'mosaico.list.inspect':
          case 'mosaico.list.add':
            if (!mosaicoDomain)
              throw new ProtocolError('SERVICE_UNAVAILABLE', 'Mosaico list domain disabled');
            return mosaicoDomain.run(operation.slice('mosaico.list.'.length), params);
          case 'mosaico.capture.run':
            if (!captureDomain)
              throw new ProtocolError('SERVICE_UNAVAILABLE', 'Mosaico capture disabled');
            return captureDomain.run(params, { signal });
          case 'network.contracts.summary':
            return requireRegistry().summary();
          case 'network.contracts.page':
            return requireRegistry().page(params.index ?? 0);
          case 'network.contracts.history':
            return requireRegistry().history(params);
          case 'network.contracts.diff':
            return requireRegistry().diff(params);
          case 'network.start':
            return inspector.start(params);
          case 'network.stop':
            return inspector.stop(params.captureId);
          case 'network.status':
            return inspector.status(params.captureId);
          case 'network.get':
            return inspector.get(params.captureId, params);
          case 'network.list':
            return inspector.list(params.captureId, params);
          case 'network.clear':
            return inspector.clear(params.captureId);
          default:
            return (dispatcher?.dispatch ?? createSessionDispatcher(daemon, execute))(request);
        }
      },
    });
  } catch (error) {
    await inspector.close();
    await registry?.close();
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
        .finally(() => inspector.close())
        .finally(() => registry?.close())
        .finally(() => daemon.stop())
        .finally(() => dispatcher?.close())
        .finally(() => memory?.close());

      return shutdown;
    },
  };
}
