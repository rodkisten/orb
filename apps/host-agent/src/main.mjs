import { startHostService } from './service.mjs';

try {
  const service = await startHostService();
  console.log('Orb Host Agent listening on loopback');
  const stop = () => {
    void service.stop().catch(() => {
      process.exitCode = 1;
    });
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  console.error('Orb Host Agent startup failed:', error?.message ?? error);
  process.exitCode = 1;
}
