import { readFile, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { createMosaicoCaptureClient } from './session-mosaico-capture-api.mjs';

const environments = {
  development: {
    origin: 'https://dev.mosaico.migos.club',
    tokenFile: 'mosaico-api-dev-token',
  },
  production: {
    origin: 'https://mosaico.migos.club',
    tokenFile: 'mosaico-api-token',
  },
};

async function readProtected(path) {
  const info = await lstat(path);

  if (!info.isFile() || (info.mode & 0o077) !== 0 || info.size > 4096) {
    throw new Error('INVALID_CONFIGURATION_FILE');
  }

  return (await readFile(path, 'utf8')).trim();
}

export async function loadMosaicoAuthorizer({ directory = '/run/prisma', fetchImpl = fetch } = {}) {
  let token;
  let environment;
  let configuration;
  let supportsAuthorIdentity = false;

  try {
    environment = await readProtected(join(directory, 'mosaico-environment'));

    if (!Object.hasOwn(environments, environment)) return null;

    configuration = environments[environment];
    token = await readProtected(join(directory, configuration.tokenFile));

    if (token.length < 32 || /\s/.test(token)) return null;
  } catch {
    return null;
  }

  try {
    const capability = await readProtected(join(directory, 'mosaico-capture-author-identity'));

    supportsAuthorIdentity = capability === `${environment}:migration-0015:enabled`;
  } catch {
    // Legacy transport remains the default.
  }

  const authorize = async ({ operationId, leaseToken, accountId, listId, userId }) => {
    const response = await fetchImpl(
      configuration.origin + '/v1/operations/' + operationId + '/authorize-member',
      {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: {
          Authorization: 'Bearer ' + token,
          'X-Operation-Lease': leaseToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ accountId, listId, userId, action: 'add' }),
      },
    );

    if (!response.ok) throw new Error('LEASE_LOST');

    const result = await response.json();

    if (result.authorized !== true || !Number.isSafeInteger(result.leaseUntil))
      throw new Error('LEASE_LOST');

    return result.leaseUntil;
  };

  return Object.assign(authorize, {
    environment,
    capture: createMosaicoCaptureClient({
      origin: configuration.origin,
      token,
      fetchImpl,
      supportsAuthorIdentity,
    }),
  });
}
