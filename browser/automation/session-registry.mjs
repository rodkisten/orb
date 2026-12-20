import { randomUUID } from "node:crypto";
import { pauseSession, resumeSession } from "./session-ownership.mjs";
import { ProtocolError } from "./session-protocol.mjs";

function describe(session, now = Date.now) {
  const page = session.page;
  let url;
  try {
    url = typeof page?.url === "function" ? page.url() : undefined;
  } catch {
    url = undefined;
  }
  // Never leak credentials or query secrets in the exposed URL.
  const sanitizedUrl = (() => {
    if (typeof url !== "string" || !url) return undefined;
    try {
      const parsed = new URL(url);
      parsed.username = "";
      parsed.password = "";
      return parsed.origin + parsed.pathname;
    } catch {
      return undefined;
    }
  })();
  return {
    id: session.id,
    state: session.closing
      ? "closing"
      : session.busy
        ? "busy"
        : session.mode === "automation" && session.expiresAt <= now()
          ? "expired"
          : "idle",
    url: sanitizedUrl,
    ttlMs: Math.max(0, session.expiresAt - now()),
    expiresAt: session.expiresAt,
    busy: session.busy,
    mode: session.mode,
    ownership: session.mode,
    lastActivityAt: session.lastActivityAt ?? null,
    closing: session.closing,
    ...(session.tabId ? { tabId: session.tabId } : {}),
  };
}

function createSession(page, expiresAt, now = Date.now) {
  return {
    id: randomUUID(),
    page,
    expiresAt,
    busy: false,
    mode: "automation",
    closing: false,
    pending: null,
    controller: null,
    lastActivityAt: now(),
    // CDP target id of the page. Resolved lazily via Target.getTargetInfo (the
    // stable Chrome identity that survives processes), then cached. Never leak
    // the CDP URL. Undefined until resolved.
    tabId: undefined,
    tabIdResolved: false,
  };
}

// Resolve the real CDP target id for a session's page. This is the identity the
// network inspector binds to. We use a temporary CDP session and
// Target.getTargetInfo, matching selkies-batch, rather than Playwright internals
// (page._guid) which is not guaranteed to equal the CDP target id used by the
// 9222 devtools endpoint.
async function resolveTabId(session, context) {
  if (session.tabIdResolved) return session.tabId;
  if (!context || typeof context.newCDPSession !== "function") return undefined;
  let cdp;
  try {
    cdp = await context.newCDPSession(session.page);
    const { targetInfo } = await cdp.send("Target.getTargetInfo");
    const id = targetInfo?.targetId;
    if (typeof id === "string" && /^[\w-]{1,128}$/.test(id)) {
      session.tabId = id;
      session.tabIdResolved = true;
    }
  } catch {
    // Leave tabId undefined; the inspector will report a clean unavailable.
    session.tabIdResolved = false;
  } finally {
    await cdp?.detach().catch(() => {});
  }
  return session.tabId;
}

async function runOperation(session, operation, renew) {
  if (session.mode !== "automation") {
    throw new ProtocolError(
      "SESSION_MANUAL",
      "Resume the session before running automation",
    );
  }
  if (session.busy) {
    throw new ProtocolError("SESSION_BUSY", "Session busy");
  }

  session.busy = true;
  session.controller = new AbortController();
  session.expiresAt = renew();
  session.lastActivityAt = Date.now();

  const pending = Promise.resolve().then(() =>
    operation(session.page, session.controller.signal),
  );

  session.pending = pending.catch(() => {});

  try {
    return await pending;
  } finally {
    session.busy = false;
    session.controller = null;
    session.pending = null;
    session.expiresAt = renew();
    session.lastActivityAt = Date.now();
  }
}

async function releaseSession(session, preserve, remove) {
  if (session.closing) {
    throw new ProtocolError("SESSION_UNAVAILABLE", "Session closing");
  }

  session.closing = true;
  session.controller?.abort();

  try {
    await session.pending;

    if (!preserve && !session.page.isClosed()) {
      await session.page.close();
    }

    remove(session.id);
  } catch (error) {
    session.closing = false;
    throw error;
  }
}

export function createSessionRegistry({
  context,
  ttlMs = 300000,
  maxSessions = 4,
  now = Date.now,
}) {
  const sessions = new Map();
  const renew = () => now() + ttlMs;

  let opening = 0;
  let stopping = false;

  function get(id) {
    const session = sessions.get(id);

    if (
      !session ||
      session.closing ||
      (session.mode === "automation" && session.expiresAt <= now())
    ) {
      throw new ProtocolError("SESSION_UNAVAILABLE", "Session unavailable");
    }

    return session;
  }

  const release = (session, preserve = false) =>
    releaseSession(session, preserve, (id) => sessions.delete(id));

  return {
    async pause(id) {
      const session = await pauseSession(get(id), (key) =>
        sessions.delete(key),
      );

      return describe(session, now);
    },

    resume(id) {
      const session = resumeSession(get(id), renew, (key) =>
        sessions.delete(key),
      );

      return describe(session, now);
    },
    async open() {
      if (stopping || sessions.size + opening >= maxSessions) {
        throw new Error("Session capacity unavailable");
      }

      opening++;

      try {
        const page = await context.newPage();

        if (stopping) {
          await page.close();
          throw new Error("Registry stopping");
        }

        const session = createSession(page, renew(), now);

        sessions.set(session.id, session);

        return describe(session, now);
      } finally {
        opening--;
      }
    },

    list() {
      return [...sessions.values()].map((session) => describe(session, now));
    },

    // Resolve the CDP tab id bound to a session. Used by the network inspector
    // so callers address captures by session instead of a raw tab id.
    async tabId(id) {
      return resolveTabId(get(id), context);
    },

    async run(id, operation) {
      return runOperation(get(id), operation, renew);
    },

    async close(id) {
      const session = get(id);

      if (session.mode !== "automation") {
        throw new ProtocolError(
          "SESSION_MANUAL",
          "Manual tabs cannot be closed by automation",
        );
      }

      await release(session);
    },

    async takeover(id) {
      const session = get(id);

      if (session.mode === "draining") {
        throw new ProtocolError(
          "SESSION_BUSY",
          "Ownership transfer in progress",
        );
      }

      await release(session, true);
    },

    async sweep() {
      const expired = [...sessions.values()].filter(
        (session) =>
          !session.closing &&
          (session.page.isClosed() ||
            (session.mode === "automation" && session.expiresAt <= now())),
      );

      return Promise.allSettled(
        expired.map((session) =>
          release(session, session.mode !== "automation"),
        ),
      );
    },

    async stop() {
      stopping = true;

      return Promise.allSettled(
        [...sessions.values()]
          .filter((session) => !session.closing)
          .map((session) => release(session, session.mode !== "automation")),
      );
    },
  };
}
