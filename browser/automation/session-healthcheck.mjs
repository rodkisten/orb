import { createSessionClient } from './session-client.mjs';

try {
  const client = createSessionClient({
    path: '/run/prisma/sessions.sock',
    timeoutMs: 3000,
  });

  const health = await client.health();
  const memory = await client.memoryHealth();

  if (health.state !== 'running' || memory?.state !== 'ready') {
    throw new Error('Session service unavailable');
  }

  console.log(
    JSON.stringify({
      available: true,
      state: health.state,
      sessions: health.sessions,
      capacity: health.capacity,
      manual: health.manual,
      busy: health.busy,
      memory,
    }),
  );
} catch {
  console.error('Prisma session service unavailable');
  process.exitCode = 1;
}
