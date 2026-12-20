import { ProtocolError } from "./session-protocol.mjs";

export async function pauseSession(session, remove) {
  if (session.mode === "manual") {
    return session;
  }

  if (session.mode !== "automation") {
    throw new ProtocolError("SESSION_BUSY", "Ownership transfer in progress");
  }

  session.mode = "draining";
  session.controller?.abort();

  try {
    await session.pending;

    if (session.page.isClosed()) {
      remove(session.id);
      throw new Error("Session unavailable");
    }

    await session.page.bringToFront();
    session.mode = "manual";
    session.expiresAt = null;

    return session;
  } catch (error) {
    session.mode = "manual";
    session.expiresAt = null;
    throw error;
  }
}

export function resumeSession(session, renew, remove) {
  if (session.mode !== "manual") {
    throw new ProtocolError(
      "SESSION_BUSY",
      "Session is not available for resumption",
    );
  }

  if (session.page.isClosed()) {
    remove(session.id);
    throw new Error("Session unavailable");
  }

  session.mode = "automation";
  session.expiresAt = renew();

  return session;
}
