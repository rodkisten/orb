import { readFile, stat } from 'node:fs/promises';

const secretPath = '/run/prisma/mosaico-api-token';

export async function loadMosaicoAuthorizer() {
  let token;
  try {
    const info = await stat(secretPath);
    if (!info.isFile() || (info.mode & 0o077) !== 0 || info.size > 4096) return null;
    token = (await readFile(secretPath, 'utf8')).trim();
    if (token.length < 32 || /\s/.test(token)) return null;
  } catch {
    return null;
  }

  return async ({ operationId, leaseToken, accountId, listId, userId }) => {
    const response = await fetch(
      'https://mosaico.migos.club/v1/operations/' + operationId + '/authorize-member',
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
}
