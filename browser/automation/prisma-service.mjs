import { createServer } from 'node:net';
import { chmod, mkdir, unlink } from 'node:fs/promises';
import { attachPrisma } from './attach-prisma.mjs';

if (process.env.ORB_PRISMA !== '1') throw new Error('Dedicated Prisma instance required');
const dir = '/tmp/orbrowser/prisma';
const socket = dir + '/capture.sock';
await mkdir(dir, { recursive: true, mode: 0o700 });
let capture;
let busy = false;
async function dispatch(operation) {
  if (busy) throw new Error('Capture busy');
  busy = true;
  try {
    if (operation === 'start') {
      if (!capture) capture = await attachPrisma();
      return { active: true };
    }
    if (operation === 'status') return { active: Boolean(capture) };
    if (operation === 'network') return capture ? { requests: capture.network(), dom: await capture.dom() } : { requests: [], dom: null };
    if (operation === 'stop') {
      if (capture) await capture.detach();
      capture = undefined;
      return { active: false };
    }
    throw new Error('Unsupported operation');
  } finally { busy = false; }
}
const server = createServer(client => {
  let input = '';
  let handled = false;
  client.setTimeout(10000, () => client.destroy());
  client.on('error', () => client.destroy());
  client.on('data', async chunk => {
    if (handled) return;
    input += chunk.toString('utf8');
    if (input.length > 128) return client.destroy();
    if (!input.includes('\n')) return;
    handled = true;
    try {
      const result = await dispatch(input.trim());
      client.end(JSON.stringify({ result }) + '\n');
    } catch {
      client.end(JSON.stringify({ error: 'Capture operation failed' }) + '\n');
    }
  });
});
server.listen(socket, async () => { await chmod(socket, 0o600); });
async function shutdown() {
  server.close();
  try { if (capture) await capture.detach(); } finally {
    await unlink(socket).catch(() => {});
    process.exit(0);
  }
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
