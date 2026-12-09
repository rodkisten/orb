import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { runRepairProviders } from '../packages/runner-core/src/repair-providers.mjs';
import { scanOxlint, compareDiagnostics } from '../packages/runner-core/src/repair-diagnostics.mjs';
import { nativeRepairProviders } from '../packages/runner-core/src/repair-native.mjs';

// The engine is independent of CLI, API and commit adapters.
function run(cwd, command, args) {
  const start = Date.now();
  const result = spawnSync(command, args, {
    cwd, encoding: 'utf8', timeout: 600_000, maxBuffer: 32 * 1024 * 1024,
  });
  return { command, args, exitCode: result.status, durationMs: Date.now() - start,
    stdout: result.stdout ?? '', stderr: result.stderr ?? '',
    error: result.error?.message ?? null };
}

function passed(step) {
  return step.exitCode === 0 && !step.error;
}

export async function repairDryRun(root, reportDir) {
  const id = randomUUID();
  const report = { version: 1, id, mode: 'dry-run', source: 'HEAD',
    status: 'running', ai: { enabled: false }, steps: [], cleanup: null };
  const temp = mkdtempSync(join(tmpdir(), 'orb-repair-'));
  const checkout = join(temp, 'checkout');
  let attached = false;
  try {
    const head = run(root, 'git', ['rev-parse', 'HEAD']);
    if (!passed(head)) throw new Error(head.stderr || 'Cannot resolve HEAD');
    report.sha = head.stdout.trim();
    const add = run(root, 'git', ['worktree', 'add', '--detach', checkout, report.sha]);
    if (!passed(add)) throw new Error(add.stderr || 'Cannot create worktree');
    attached = true;
    const install = run(checkout, 'pnpm', ['install', '--frozen-lockfile']);
    report.steps.push(install);
    if (!passed(install)) throw new Error('Dependency installation failed');
    const execute = (command, args) => run(checkout, command, args);
    const before = scanOxlint(checkout, execute);
    report.providers = await runRepairProviders(nativeRepairProviders(), {
      mode: 'dry-run', root: checkout,
      execute: (command, args) => run(checkout, command, args),
      fingerprint: () => {
        const diff = run(checkout, 'git', ['diff', '--binary', 'HEAD']);
        if (!passed(diff)) throw new Error('Cannot fingerprint checkout');
        return createHash('sha256').update(diff.stdout).digest('hex');
      },
    });
    for (const args of [
      ['format:ox:check'], ['lint:ox'], ['quality:check'], ['typecheck'], ['test'],
    ]) {
      report.steps.push(run(checkout, 'pnpm', args));
    }
    const after = scanOxlint(checkout, execute);
    report.diagnostics = { before, after, comparison: compareDiagnostics(before, after) };
    report.diff = run(checkout, 'git', ['diff', '--binary', 'HEAD']);
    report.status = report.steps.every(passed) && report.providers.every(p => ['changed', 'unchanged'].includes(p.status)) && passed(report.diff)
      ? 'passed' : 'unresolved';
  } catch (error) {
    report.status = 'error';
    report.error = String(error);
  } finally {
    if (attached) {
      report.cleanup = run(root, 'git', ['worktree', 'remove', '--force', checkout]);
      if (!passed(report.cleanup)) report.status = 'error';
    }
    if (!attached || passed(report.cleanup)) rmSync(temp, { recursive: true, force: true });
    mkdirSync(reportDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(reportDir, id + '.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
  }
  return report;
}

if (process.argv[2] === '--dry-run') {
  const root = process.cwd();
  const args = process.argv.slice(3);
  const summary = args.includes('--summary');
  const positional = args.filter(arg => arg !== '--summary');
  if (positional.length > 1 || positional.some(arg => arg.startsWith('-')))
    throw new Error('Usage: --dry-run [--summary] [report-directory]');
  const reportDir = resolve(positional[0] ?? join(tmpdir(), 'orb-repair-reports'));
  const report = await repairDryRun(root, reportDir);
  const output = summary ? {
    id: report.id, sha: report.sha, status: report.status,
    error: report.error,
    reportPath: join(reportDir, report.id + '.json'),
    providers: report.providers,
    diagnostics: report.diagnostics?.comparison,
    affectedSource: report.diagnostics?.after.slice(0, 10).map(({ rule, file, line, column, message, repairStrategy, excerpt }) => ({ rule, file, line, column, message, repairStrategy, excerpt })),
    steps: report.steps.map(step => ({
      task: step.args.join(' '), exitCode: step.exitCode,
      durationMs: step.durationMs, error: step.error,
      ...(passed(step) || step.args[0] === 'lint:ox' ? {} : {
        outputTail: (step.stdout + '\n' + step.stderr).trim().slice(-1200),
      }),
    })),
    diffBytes: Buffer.byteLength(report.diff?.stdout ?? ''),
    cleanup: report.cleanup ? passed(report.cleanup) : null,
  } : report;
  console.log(JSON.stringify(output, null, 2));
  process.exitCode = report.status === 'passed' ? 0 : 1;
}
