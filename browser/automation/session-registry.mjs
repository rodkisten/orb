import { randomUUID } from 'node:crypto';

function describe(session) {
  return {
    id: session.id,
    expiresAt: session.expiresAt,
    busy: session.busy,
    closing: session.closing,
  };
}

function createSession(page, expiresAt) {
  return {
    id: randomUUID(),
    page,
    expiresAt,
    busy: false,
    closing: false,
    pending: null,
    controller: null,
  };
}

async function runOperation(session, operation, renew) {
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

    if (!session || session.closing || session.expiresAt <= now()) {
      throw new Error('Session unavailable');
    }

    return session;
  }

  async function release(session, preserve = false) {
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

      sessions.delete(session.id);
    } catch (error) {
      session.closing = false;
      throw error;
    }
  }

  return {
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
      await release(get(id));
    },

    async takeover(id) {
      await release(get(id), true);
    },

    async sweep() {
      const expired = [...sessions.values()].filter(
        (session) => !session.closing && session.expiresAt <= now(),
      );

      return Promise.allSettled(expired.map((session) => release(session)));
    },

    async stop() {
      stopping = true;

      return Promise.allSettled(
        [...sessions.values()]
          .filter((session) => !session.closing)
          .map((session) => release(session)),
      );
    },
  };
}
