import { createConnection } from 'node:net';
const operation = process.argv[2];
if (!['start', 'status', 'network', 'stop'].includes(operation)) throw new Error('Unsupported operation');
const client = createConnection('/tmp/orbrowser/prisma/capture.sock');
client.setTimeout(15000, () => client.destroy(new Error('Capture timeout')));
client.on('connect', () => client.write(operation + '\n'));
client.on('data', chunk => process.stdout.write(chunk));
client.on('error', error => { console.error(error.message); process.exitCode = 1; });
