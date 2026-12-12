import { reportRunnerError } from './report-error.mjs';
import { startService } from './service.mjs';

try {
  const service = await startService();
  console.log('Orb Runner listening on loopback');
  const stop = () => {
    void service.stop().catch(async () => {
      await reportRunnerError({ task: 'service' }, 'shutdown_failed');
      process.exitCode = 1;
    });
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch {
  await reportRunnerError({ task: 'service' }, 'startup_failed');
  console.error('Orb Runner startup failed');
  process.exitCode = 1;
}
