import { ProtocolError, validateRequest } from "./session-protocol.mjs";

import { createSessionDispatcher } from "./session-dispatch.mjs";

import { createSemanticMemory } from "./session-semantic.mjs";

function requireVersion(value) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new ProtocolError("INVALID_REQUEST", "Invalid snapshot version");
  }
}

export function createMemoryDispatcher(daemon, memory, execute) {
  const base = createSessionDispatcher(daemon, execute);

  const semantic = createSemanticMemory(memory);

  async function dispatch(input) {
    const request = validateRequest(input);
    const { operation, params } = request;
    const { sessionId } = params;

    await semantic.retain(daemon.list().map(({ id }) => id));

    switch (operation) {
      case "session.memory.health":
        return memory.health();

      case "session.snapshot":
        return daemon.run(sessionId, (page, signal) =>
          semantic.snapshot(sessionId, page, signal),
        );

      case "session.history":
        return memory.history(sessionId, params.index ?? 0);

      case "session.diff":
        requireVersion(params.from);
        requireVersion(params.to);

        return memory.diff(sessionId, params.from, params.to);

      case "session.run":
        if (params.ref) {
          return daemon.run(sessionId, (page, signal) =>
            semantic.act(sessionId, page, signal, params),
          );
        }

        return daemon.run(sessionId, async (page, signal) => {
          await semantic.invalidate(sessionId);

          const action =
            execute ??
            (await import("./session-actions.mjs")).executeSessionAction;

          return action(page, signal, params);
        });

      case "session.batch":
        // Batches may move the page (navigate/scroll/activate), which invalidates
        // existing semantic references. Drop them, then run the bounded batch.
        await semantic.invalidate(sessionId);

        return base(request);

      case "session.pause": {
        try {
          return await base(request);
        } finally {
          await semantic.invalidate(sessionId);
        }
      }

      case "session.resume":
        return base(request);

      case "session.close":
      case "session.takeover": {
        const result = await base(request);
        await semantic.invalidate(sessionId);
        return result;
      }

      default:
        return base(request);
    }
  }

  return {
    dispatch,
    close: () => semantic.close(),
  };
}
