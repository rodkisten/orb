import { startService } from './service.mjs';

try {
  const service = await startService();
  console.log('Orb Runner listening on loopback');
  const stop = () => {
    void service.stop().catch(() => {
      process.exitCode = 1;
    });
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch {
  console.error('Orb Runner startup failed');
  process.exitCode = 1;
}
