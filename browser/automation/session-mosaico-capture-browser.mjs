// These functions are serialized into the X page by the Prisma CDP domain.
// Do not return bearer tokens, cookies, GraphQL payloads or media URLs.
export async function discoverXBearer() {
  const urls = [
    ...new Set([
      ...Array.from(document.scripts, (script) => script.src),
      ...performance.getEntriesByType('resource').map((entry) => entry.name),
    ]),
  ]
    .filter((source) => {
      try {
        const url = new URL(source);
        return (
          url.origin === 'https://abs.twimg.com' &&
          /\.m?js$/.test(url.pathname) &&
          !url.search &&
          !url.hash
        );
      } catch {
        return false;
      }
    })
    .slice(0, 48);

  for (let offset = 0; offset < urls.length; offset += 4) {
    const scripts = await Promise.all(
      urls.slice(offset, offset + 4).map(async (url) => {
        try {
          const response = await fetch(url, {
            credentials: 'omit',
            redirect: 'error',
            signal: AbortSignal.timeout(4000),
          });
          if (!response.ok) return '';
          const script = await response.text();
          return script.length <= 16000000 ? script : '';
        } catch {
          return '';
        }
      }),
    );

    for (const script of scripts) {
      const token = script.match(/AAAA[A-Za-z0-9%_-]{70,250}/)?.[0];
      if (token) return token;
    }
  }

  throw new Error('CLIENT_UNAVAILABLE');
}

export async function xCapturePageOperation(input, parseTimeline, findBearer) {
  function accountIdentity() {
    if (!['https://x.com', 'https://twitter.com'].includes(location.origin))
      throw new Error('ORIGIN_MISMATCH');

    const account = document.cookie.match(/(?:^|;\s*)twid=(?:u%3D|u=)(\d+)/)?.[1];
    if (!account || account !== input.accountId) throw new Error('ACCOUNT_MISMATCH');
    return account;
  }

  function selectTemplate() {
    const expected = '/graphql/' + input.contract.queryId + '/' + input.contract.operation;
    const allowedHosts = new Set(['x.com', 'api.x.com', 'twitter.com', 'api.twitter.com']);
    const resources = performance.getEntriesByType('resource');
    for (let index = resources.length - 1; index >= 0; index--) {
      let url;
      try {
        url = new URL(resources[index].name);
      } catch {
        continue;
      }
      if (
        url.protocol !== 'https:' ||
        !allowedHosts.has(url.hostname) ||
        ![expected, '/i/api' + expected, '/api' + expected].includes(url.pathname) ||
        url.username ||
        url.password ||
        url.port ||
        url.hash
      )
        continue;

      let variables;
      try {
        variables = JSON.parse(url.searchParams.get('variables'));
      } catch {
        continue;
      }
      if (
        !variables ||
        typeof variables !== 'object' ||
        Array.isArray(variables) ||
        !Number.isSafeInteger(variables.count)
      )
        continue;
      if (input.kind === 'likes' && variables.userId !== input.accountId) continue;
      if (input.kind === 'list' && variables.listId !== input.sourceId.slice(5)) continue;
      return { url, variables };
    }
    throw new Error('TEMPLATE_UNAVAILABLE');
  }

  function rateLimit(response) {
    const now = Date.now();
    const remaining = response.headers.get('x-rate-limit-remaining');
    const reset = response.headers.get('x-rate-limit-reset');
    const retry = response.headers.get('retry-after');
    const resetMs = /^\d+$/.test(reset ?? '') ? Number(reset) * 1000 : 0;
    const retryMs = /^\d+$/.test(retry ?? '')
      ? now + Number(retry) * 1000
      : Date.parse(retry ?? '');
    if (response.status !== 429 && remaining !== '0') return 0;
    return Math.max(
      response.status === 429 ? now + 300000 : now + 60000,
      Number.isSafeInteger(resetMs) ? resetMs + 1000 : 0,
      Number.isFinite(retryMs) ? retryMs : 0,
    );
  }

  try {
    accountIdentity();
    if (input.action === 'identity') return { code: 'OK', accountId: input.accountId };
    if (
      input.contract.method !== 'GET' ||
      !Number.isSafeInteger(input.leaseUntil) ||
      input.leaseUntil <= Date.now() + 5000
    )
      throw new Error('LEASE_LOST');

    const { url, variables } = selectTemplate();
    variables.cursor = input.cursor;
    variables.count = Math.max(1, Math.min(20, variables.count));
    url.searchParams.set('variables', JSON.stringify(variables));

    const csrf = document.cookie.match(/(?:^|;\s*)ct0=([^;]+)/)?.[1];
    if (!csrf) throw new Error('CLIENT_UNAVAILABLE');
    const bearer = await findBearer();

    accountIdentity();
    if (Date.now() >= input.leaseUntil - 5000) throw new Error('LEASE_LOST');

    let response;
    try {
      response = await fetch(url, {
        method: 'GET',
        credentials: 'include',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: {
          authorization: 'Bearer ' + bearer,
          'x-csrf-token': decodeURIComponent(csrf),
          'x-twitter-active-user': 'yes',
          'x-twitter-auth-type': 'OAuth2Session',
          accept: 'application/json',
        },
      });
    } catch {
      throw new Error('TRANSPORT_UNAVAILABLE');
    }

    accountIdentity();
    const until = rateLimit(response);
    if (response.status === 429) return { code: 'RATE_LIMITED', until };
    if (!response.ok) throw new Error('UPSTREAM_REJECTED');

    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error('INVALID_RESPONSE');
    }
    if (payload?.errors?.length) throw new Error('GRAPHQL_REJECTED');
    const parsed = parseTimeline(payload?.data, input.kind, input.filters);
    return { code: 'OK', ...parsed, until };
  } catch (error) {
    const allowed = new Set([
      'ORIGIN_MISMATCH',
      'ACCOUNT_MISMATCH',
      'CONTRACT_DRIFT',
      'CLIENT_UNAVAILABLE',
      'TEMPLATE_UNAVAILABLE',
      'LEASE_LOST',
      'RATE_LIMITED',
      'UPSTREAM_REJECTED',
      'GRAPHQL_REJECTED',
      'INVALID_RESPONSE',
      'TRANSPORT_UNAVAILABLE',
    ]);
    return {
      code: allowed.has(error?.message) ? error.message : 'TRANSPORT_UNAVAILABLE',
    };
  }
}

