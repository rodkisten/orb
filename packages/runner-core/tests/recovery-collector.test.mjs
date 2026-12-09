import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectLiveRecoveryEvidence } from '../src/recovery-collector.mjs';
import { assertRecoverySafe } from '../src/recovery-guard.mjs';

const inactive = 'ActiveState=inactive\nMainPID=0\nControlPID=0\n';

test('collector uses fixed inspection commands', async () => {
  const calls = [];
  const outputs = [inactive, '', '', ''];

  const evidence = await collectLiveRecoveryEvidence({
    admission: { draining: 1 },
    inspect: async (command, args) => {
      calls.push([command, ...args]);
      return outputs.shift();
    },
  });

  assert.equal(calls.length, 4);
  assert.ok(calls[3].includes('--filter'));
  assert.ok(calls[3].includes('status=running'));
  for (const call of calls.slice(1)) {
    assert.ok(call.includes('--config'));
    assert.ok(call.includes('/var/lib/orb-runner/.docker'));
    assert.ok(call.includes('--host'));
    assert.ok(call.includes('unix:///run/user/1001/docker.sock'));
  }

  assert.equal(calls[0][0], '/usr/bin/systemctl');
  assert.equal(calls[1][0], '/usr/bin/docker');
  assert.ok(calls[1].includes('--all'));
  assert.ok(calls[2].includes('orb-restricted'));
  assert.ok(calls[2].includes('unix:///run/user/1001/docker.sock'));

  assert.doesNotThrow(() => assertRecoverySafe(evidence));
});

test('collector fails closed when any inspection fails', async () => {
  for (const failure of [0, 1, 2, 3]) {
    let index = 0;

    await assert.rejects(
      collectLiveRecoveryEvidence({
        admission: { draining: 1 },
        inspect: async () => {
          const current = index++;

          if (current === failure) throw new Error('Inspection unavailable');

          return current === 0 ? inactive : '';
        },
      }),
      /Inspection unavailable/,
    );
  }
});

test('collector does not ignore stopped executor containers', async () => {
  const outputs = [inactive, 'orb-run-abc\n', '', ''];

  const evidence = await collectLiveRecoveryEvidence({
    admission: { draining: 1 },
    inspect: async () => outputs.shift(),
  });

  assert.throws(() => assertRecoverySafe(evidence));
});

test('collector rejects malformed BuildKit history', async () => {
  const outputs = [inactive, '', 'invalid JSON'];

  await assert.rejects(
    collectLiveRecoveryEvidence({
      admission: { draining: 1 },
      inspect: async () => outputs.shift(),
    }),
  );
});

test('collector blocks active builds absent from general history', async () => {
  const outputs = [inactive, '', '', JSON.stringify({ status: 'Running' })];

  await assert.rejects(
    collectLiveRecoveryEvidence({
      admission: { draining: 1 },
      inspect: async () => outputs.shift(),
    }),
    /Active BuildKit operations remain/,
  );
});

test('collector rejects unavailable active build inventory', async () => {
  const outputs = [inactive, '', '', undefined];

  await assert.rejects(
    collectLiveRecoveryEvidence({
      admission: { draining: 1 },
      inspect: async () => outputs.shift(),
    }),
    /Active BuildKit inventory unavailable/,
  );
});
