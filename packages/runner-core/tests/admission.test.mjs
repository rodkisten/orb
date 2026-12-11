import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openQueue } from '../src/queue.mjs';

test('drain persists, rejects new jobs and permits existing jobs to finish', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orb-admission-'));
  const filename = join(directory, 'jobs.sqlite');
  const repositories = ['rodkisten/orb'];
  const input = {
    repository: repositories[0],
    sha: 'a'.repeat(40),
    task: 'typecheck',
  };
  let queue;
  try {
    queue = openQueue(filename, repositories);
    const id = queue.enqueue(input);
    queue.setDraining(true);
    assert.throws(() => queue.enqueue(input), { code: 'RUNNER_DRAINING' });
    assert.equal(queue.admissionStatus().queued, 1);
    queue.close();
    queue = null;
    queue = openQueue(filename, repositories);
    assert.equal(queue.admissionStatus().draining, 1);
    assert.equal(queue.claim().id, id);
    assert.equal(queue.admissionStatus().running, 1);
    assert.equal(queue.finish(id, { status: 'succeeded' }), true);
    assert.equal(queue.admissionStatus().running, 0);
    queue.setDraining(false);
    assert.ok(queue.enqueue(input));
  } finally {
    queue?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
