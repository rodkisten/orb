import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Host Agent self-update stays inside the rod user boundary', async () => {
  const [executor, updater, unit, installer] = await Promise.all([
    readFile(new URL('../src/executor.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../../../deploy/host-agent/self-update.sh', import.meta.url), 'utf8'),
    readFile(new URL('../../../deploy/host-agent/orb-host-agent.service', import.meta.url), 'utf8'),
    readFile(new URL('../../../deploy/host-agent/install.sh', import.meta.url), 'utf8'),
  ]);

  assert.match(executor, /argv:\s*\[\s*(["\x27])orb-host-agent-refresh\1\s*\]/);
  assert.doesNotMatch(updater, /\bsudo\b/);
  assert.match(updater, /systemd-run[\s\\]+--user/);
  assert.match(updater, /--collect/);
  assert.doesNotMatch(updater, /--on-active/);
  assert.match(unit, /EnvironmentFile=%h\/\.config\/orb-host-agent\/env/);
  assert.match(unit, /runtime\/current\/src\/main\.mjs/);
  assert.match(unit, /NoNewPrivileges=true/);
  assert.match(installer, /loginctl enable-linger/);
  assert.match(installer, /systemctl --user/);
  assert.doesNotMatch(installer, /NOPASSWD/);
});

test('relocated source is validated after synchronization', async () => {
  const fs = await import('node:fs/promises');
  const assert = await import('node:assert/strict');
  const script = await fs.readFile(
    new URL('../../../deploy/host-agent/self-update.sh', import.meta.url),
    'utf8',
  );

  const merge = script.indexOf('merge --ff-only');
  const sourceGuard = script.indexOf('Host Agent source is missing');

  assert.ok(merge >= 0);
  assert.ok(sourceGuard > merge);
  assert.ok(script.includes('apps/host-agent packages/host-agent'));
  assert.ok(script.includes('"$source_path/src" "$source_path/package.json"'));
  assert.ok(script.includes('layouts+=("$candidate")'));
  assert.ok(script.includes('${#layouts[@]} -eq 1'));
  assert.ok(script.includes('--strip-components=2'));
});

test('scheduled updater uses a stable private copy', async () => {
  const script = await readFile(
    new URL('../../../deploy/host-agent/self-update.sh', import.meta.url),
    'utf8',
  );

  assert.ok(script.includes('.scheduled-update-XXXXXXXX'));
  assert.ok(script.includes('chmod 0700 "$scheduled_helper"'));
  assert.ok(script.includes('cp -- "${BASH_SOURCE[0]}"'));
  assert.ok(script.includes('/usr/bin/bash "$1" --apply'));
});
