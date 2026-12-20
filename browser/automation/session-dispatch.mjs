import { ProtocolError, validateRequest } from "./session-protocol.mjs";

import {
  executeSessionAction,
  executeSessionBatch,
} from "./session-actions.mjs";

export function createSessionDispatcher(
  daemon,
  execute = executeSessionAction,
) {
  return async function dispatch(input) {
    const request = validateRequest(input);
    const { operation, params } = request;
    const { sessionId } = params;

    switch (operation) {
      case "health":
        return daemon.health();

      case "session.create":
        return daemon.create();

      case "session.list":
        return daemon.list();

      case "session.status":
        return daemon.status(sessionId);

      case "session.close":
        return daemon.close(sessionId);

      case "session.pause":
        return daemon.pause(sessionId);

      case "session.resume":
        return daemon.resume(sessionId);

      case "session.takeover":
        return daemon.takeover(sessionId);

      case "session.run":
        return daemon.run(sessionId, (page, signal) =>
          execute(page, signal, params),
        );

      case "session.batch":
        return daemon.run(sessionId, (page, signal) =>
          executeSessionBatch(page, signal, params),
        );

      default:
        throw new ProtocolError(
          "UNSUPPORTED_OPERATION",
          "Unsupported operation",
        );
    }
  };
}
