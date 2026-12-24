import { BrowserController } from './controller.mjs';
import { serve } from './stdio.mjs';

try {
  await serve(new BrowserController(), process.stdin, process.stdout);
} catch {
  process.stderr.write('Browser transport terminated\n');
  process.exitCode = 1;
}
