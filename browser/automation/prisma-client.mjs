import { createConnection } from 'node:net';
const command = process.argv[2];
const operation =
  command === 'contracts' && process.argv[3] ? `contracts:${process.argv[3]}` : command;
if (
  !['start', 'status', 'network', 'stop', 'contracts'].includes(operation) &&
  !/^contracts:[0-9]{1,4}$/.test(operation)
)
  throw new Error('Unsupported operation');
const client = createConnection('/tmp/orbrowser/prisma/capture.sock');
client.setTimeout(15000, () => client.destroy(new Error('Capture timeout')));
client.on('connect', () => client.write(operation + '\n'));
client.on('data', (chunk) => process.stdout.write(chunk));
client.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
