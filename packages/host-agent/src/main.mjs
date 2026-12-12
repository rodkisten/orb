import { reportHostError } from './report-error.mjs';
import { startHostService } from './service.mjs';

try {
  const service = await startHostService();
  console.log('Orb Host Agent listening on loopback');
  const stop = () => {
    void service.stop().catch(async () => {
      await reportHostError('shutdown_failed');
      process.exitCode = 1;
    });
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  await reportHostError('startup_failed');
  console.error('Orb Host Agent startup failed:', error?.message ?? error);
  process.exitCode = 1;
}
