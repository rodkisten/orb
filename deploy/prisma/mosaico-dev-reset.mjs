import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

const workers = ['mosaico-dev', 'mosaico-studio-dev'];
const origin = 'https://dev.mosaico.migos.club';
const binding = 'LISTS_API_TOKEN';

class ResetError extends Error {}

async function privateFile(path) {
  try {
    const info = await lstat(path);

    if (!info.isFile() || info.uid !== process.getuid() || info.mode & 0o077 || info.size > 16384) {
      throw new ResetError('Unsafe credential file: ' + path);
    }

    return (await readFile(path, 'utf8')).trim();
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function privateDirectory(path) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const info = await lstat(path);

  if (!info.isDirectory() || info.uid !== process.getuid() || info.mode & 0o022) {
    throw new ResetError('Unsafe credential directory: ' + path);
  }
}

async function atomicWrite(path, value) {
  await privateFile(path);
  const temp = path + '.' + randomBytes(8).toString('hex');

  try {
    await writeFile(temp, value + '\n', { mode: 0o600, flag: 'wx' });
    await rename(temp, path);
  } finally {
    await unlink(temp).catch(() => {});
  }
}

export async function cloudflareCredential(home, env = process.env) {
  if (env.CLOUDFLARE_API_TOKEN) return env.CLOUDFLARE_API_TOKEN.trim();
  const raw = await privateFile(join(home, '.config/rod/secrets/cloudflare-api-token'));

  if (raw) return raw;
  const config = await privateFile(join(home, '.config/rod/credentials/cloudflare.env'));

  return config ? (parseEnv(config).CLOUDFLARE_API_TOKEN ?? '').trim() : '';
}

function checkIdle() {
  const output = execFileSync(
    'docker',
    ['exec', 'prisma-sessions', 'node', '/opt/automation/session-healthcheck.mjs'],
    { encoding: 'utf8', timeout: 10000 },
  );
  const health = JSON.parse(output);

  if (health.sessions !== 0 || health.networkCaptures !== 0) {
    throw new ResetError('Prisma has active sessions or captures');
  }
}

export async function resetMosaicoDev({
  accountId,
  cloudflareToken,
  home,
  apply = false,
  fetchImpl = fetch,
  idle = checkIdle,
  log = console.log,
}) {
  if (!/^[a-f0-9]{32}$/.test(accountId)) {
    throw new ResetError('Invalid Cloudflare account ID');
  }

  if (!cloudflareToken || /\s/.test(cloudflareToken)) {
    throw new ResetError('Cloudflare deployment credential unavailable');
  }

  const state = join(home, '.local/state/prisma-selkies/sessions');
  const secrets = join(home, '.config/rod/secrets');
  const modePath = join(state, 'mosaico-environment');
  const sidecarPath = join(state, 'mosaico-api-dev-token');
  const vaultPath = join(secrets, 'mosaico-api-dev-token');
  const pendingPath = join(state, '.mosaico-api-dev-token.pending');
  const lockPath = join(state, '.mosaico-dev-reset.lock');
  await privateDirectory(state);
  await privateDirectory(secrets);
  await writeFile(lockPath, 'locked\n', { mode: 0o600, flag: 'wx' });

  async function request(url, options, label) {
    let response;

    try {
      response = await fetchImpl(url, {
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        ...options,
      });
    } catch {
      throw new ResetError(label + ': network failure or timeout');
    }

    if (!response.ok) {
      throw new ResetError(label + ': HTTP ' + response.status);
    }

    return response;
  }

  async function cloudflare(worker, method, value) {
    const url =
      'https://api.cloudflare.com/client/v4/accounts/' +
      accountId +
      '/workers/scripts/' +
      worker +
      '/secrets';
    const options = {
      method,
      headers: {
        Authorization: 'Bearer ' + cloudflareToken,
        'Content-Type': 'application/json',
      },
      ...(value
        ? {
            body: JSON.stringify({
              name: binding,
              type: 'secret_text',
              text: value,
            }),
          }
        : {}),
    };
    const response = await request(url, options, worker + ' ' + method);
    const result = await response.json();

    if (result.success !== true) {
      throw new ResetError(worker + ' ' + method + ': rejected');
    }

    return result.result;
  }

  try {
    const currentMode = await privateFile(modePath);

    if (currentMode !== null && currentMode !== 'development') {
      throw new ResetError('Refusing to overwrite non-development configuration');
    }

    await privateFile(sidecarPath);
    await privateFile(vaultPath);
    const pending = await privateFile(pendingPath);
    const health = await request(origin + '/health', {}, 'Dev health');
    const report = await health.json();

    if (
      report.status !== 'ok' ||
      report.database !== 'ok' ||
      report.environment !== 'development'
    ) {
      throw new ResetError('Dev health/environment mismatch');
    }

    for (const worker of workers) {
      const entries = await cloudflare(worker, 'GET');

      if (!Array.isArray(entries) || !entries.some((entry) => entry.name === binding)) {
        throw new ResetError(worker + ': expected existing binding not found');
      }

      log('PASS: existing dev binding ' + worker);
    }

    idle();

    if (!apply) {
      log('PASS: preflight; no secret changed');
      return;
    }

    if (pending !== null && !/^[a-f0-9]{64}$/.test(pending)) {
      throw new ResetError('Invalid pending rotation; preserve for inspection');
    }

    const next = pending ?? randomBytes(32).toString('hex');

    if (pending === null) {
      await writeFile(pendingPath, next + '\n', {
        mode: 0o600,
        flag: 'wx',
      });
    }

    for (const worker of workers) {
      await cloudflare(worker, 'PUT', next);
      log('PASS: rotated ' + worker);
    }

    const response = await request(
      origin + '/v1/lists?limit=1',
      { headers: { Authorization: 'Bearer ' + next } },
      'Authenticated API dev',
    );
    await response.body?.cancel();
    log('PASS: authenticated API dev HTTP ' + response.status);

    await atomicWrite(vaultPath, next);
    await atomicWrite(sidecarPath, next);
    await atomicWrite(modePath, 'development');
    await unlink(pendingPath);
    log('PASS: protected dev files installed; restart sidecar to activate');
  } finally {
    await unlink(lockPath);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [accountId, action] = process.argv.slice(2);

  if (!['preflight', 'apply'].includes(action)) {
    console.error('Use account ID and preflight or apply');
    process.exitCode = 1;
  } else {
    try {
      const home = homedir();
      const cloudflareToken = await cloudflareCredential(home);
      await resetMosaicoDev({
        accountId,
        cloudflareToken,
        home,
        apply: action === 'apply',
      });
    } catch (error) {
      console.error(
        error instanceof ResetError
          ? 'FAIL: ' + error.message
          : 'FAIL: unexpected provisioning error; inspect protected state',
      );
      process.exitCode = 1;
    }
  }
}
