import { randomUUID } from 'node:crypto';
import { pauseSession, resumeSession } from './session-ownership.mjs';
import { ProtocolError } from './session-protocol.mjs';

function describe(session) {
  return {
    id: session.id,
    expiresAt: session.expiresAt,
    busy: session.busy,
    mode: session.mode,
    closing: session.closing,
  };
}

function createSession(page, expiresAt) {
  return {
    id: randomUUID(),
    page,
    expiresAt,
    busy: false,
    mode: 'automation',
    closing: false,
    pending: null,
    controller: null,
  };
}

async function runOperation(session, operation, renew) {
  if (session.mode !== 'automation') {
    throw new ProtocolError('SESSION_MANUAL', 'Resume the session before running automation');
  }
  if (session.busy) {
    throw new Error('Session busy');
  }

  session.busy = true;
  session.controller = new AbortController();
  session.expiresAt = renew();

  const pending = Promise.resolve().then(() => operation(session.page, session.controller.signal));

  session.pending = pending.catch(() => {});

  try {
    return await pending;
  } finally {
    session.busy = false;
    session.controller = null;
    session.pending = null;
    session.expiresAt = renew();
  }
}

async function releaseSession(session, preserve, remove) {
  if (session.closing) {
    throw new Error('Session closing');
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
      (session.mode === 'automation' && session.expiresAt <= now())
    ) {
      throw new Error('Session unavailable');
    }

    return session;
  }

  const release = (session, preserve = false) =>
    releaseSession(session, preserve, (id) => sessions.delete(id));

  return {
    async pause(id) {
      const session = await pauseSession(get(id), (key) => sessions.delete(key));

      return describe(session);
    },

    resume(id) {
      const session = resumeSession(get(id), renew, (key) => sessions.delete(key));

      return describe(session);
    },
    async open() {
      if (stopping || sessions.size + opening >= maxSessions) {
        throw new Error('Session capacity unavailable');
      }

      opening++;

      try {
        const page = await context.newPage();

        if (stopping) {
          await page.close();
          throw new Error('Registry stopping');
        }

        const session = createSession(page, renew());

        sessions.set(session.id, session);

        return describe(session);
      } finally {
        opening--;
      }
    },

    list() {
      return [...sessions.values()].map(describe);
    },

    async run(id, operation) {
      return runOperation(get(id), operation, renew);
    },

    async close(id) {
      const session = get(id);

      if (session.mode !== 'automation') {
        throw new ProtocolError('SESSION_MANUAL', 'Manual tabs cannot be closed by automation');
      }

      await release(session);
    },

    async takeover(id) {
      const session = get(id);

      if (session.mode === 'draining') {
        throw new ProtocolError('SESSION_BUSY', 'Ownership transfer in progress');
      }

      await release(session, true);
    },

    async sweep() {
      const expired = [...sessions.values()].filter(
        (session) =>
          !session.closing &&
          (session.page.isClosed() ||
            (session.mode === 'automation' && session.expiresAt <= now())),
      );

      return Promise.allSettled(
        expired.map((session) => release(session, session.mode !== 'automation')),
      );
    },

    async stop() {
      stopping = true;

      return Promise.allSettled(
        [...sessions.values()]
          .filter((session) => !session.closing)
          .map((session) => release(session, session.mode !== 'automation')),
      );
    },
  };
}
