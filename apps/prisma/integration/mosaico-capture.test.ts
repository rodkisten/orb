import { test } from 'vitest';

test('Prisma V2 persists capture identities through Mosaico', async () => {
  await import('./mosaico-capture.mts');
}, 30_000);
