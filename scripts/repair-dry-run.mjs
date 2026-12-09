import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { runRepairProviders } from '../packages/runner-core/src/repair-providers.mjs';
import { createModuleContext } from '../packages/file-intelligence/repair-module-context.mjs';
import { createContextEngine } from '../packages/runner-core/src/repair-context.mjs';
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
    try {
      const context = createContextEngine(checkout);
      let modules;
      try { modules = createModuleContext(checkout); }
      catch (error) { report.moduleContextError = String(error); }
      report.aiContext = after.filter(d => d.repairStrategy).slice(0, 20).map(d => {
        try { return { diagnostic: d, symbol: context(d), module: modules?.(d.file) ?? null }; }
        catch (error) { return { diagnostic: d, contextError: String(error) }; }
      });
    } catch (error) { report.contextError = String(error); }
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
  const ai = args.includes('--ai');
  const positional = args.filter(arg => !['--summary', '--ai', '--json'].includes(arg));
  if (positional.length > 1 || positional.some(arg => arg.startsWith('-')))
    throw new Error('Usage: --dry-run [--summary] [report-directory]');
  const reportDir = resolve(positional[0] ?? join(tmpdir(), 'orb-repair-reports'));
  const report = await repairDryRun(root, reportDir);
  if (ai) {
    console.log(JSON.stringify({ schemaVersion: 1, sha: report.sha, status: report.status, contextError: report.contextError, moduleContextError: report.moduleContextError, tasks: report.aiContext ?? [], constraints: { preserveBehavior: true, preservePublicApi: true, allowRuleSuppression: false } }, null, 2));
  } else if (summary) {
    console.log('=== ORB REPAIR ===');
    console.log('Status: ' + report.status);
    console.log('SHA: ' + (report.sha ?? 'unknown'));
    for (const provider of report.providers ?? [])
      console.log(provider.id + ': ' + provider.status);
    for (const step of report.steps)
      console.log((passed(step) ? 'PASS ' : 'FAIL ') + step.args.join(' ') + ' (' + step.durationMs + 'ms)');
    const comparison = report.diagnostics?.comparison;
    if (comparison) {
      console.log('Diagnostics: ' + comparison.before + ' -> ' + comparison.after);
      for (const rule of comparison.rules.slice(0, 15))
        console.log(rule.rule + ': ' + rule.before + ' -> ' + rule.after);
    }
    for (const d of report.diagnostics?.after.slice(0, 5) ?? []) {
      console.log('\n' + d.file + ':' + d.line + ':' + d.column + ' ' + d.rule);
      console.log(d.message);
      for (const line of d.excerpt ?? [])
        console.log((line.line === d.line ? '> ' : '  ') + line.line + ' | ' + line.text);
    }
    if (report.error) console.log('Error: ' + report.error);
    console.log('\nReport: ' + join(reportDir, report.id + '.json'));
  } else {
    console.log(JSON.stringify(report, null, 2));
  }
  process.exitCode = report.status === 'passed' ? 0 : 1;
}
