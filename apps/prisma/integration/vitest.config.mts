import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'mosaico-*.test.ts',
      'src/prisma-capture-discovery.test.ts',
      'src/prisma-capture-executor.test.ts',
      'src/prisma-capture-fence.test.ts',
      'src/prisma-capture-guard.test.ts',
      'src/prisma-capture-reconciliation.test.ts',
      'src/prisma-capture-recovery.test.ts',
      'src/prisma-capture-runtime.test.ts',
      'src/prisma-capture-scheduler.test.ts',
    ],
    pool: 'forks',
    maxWorkers: 1,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    reporters: ['default'],
  },
});
