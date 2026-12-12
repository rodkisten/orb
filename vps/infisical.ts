import { setTimeout as delay } from 'node:timers/promises';

const keys = [
  'RUSTRAK_DSN',
  'RUSTRAK_MCP_DSN',
  'ORB_RELEASE_SHA',
  'ORB_GITHUB_APP_ID',
  'ORB_GITHUB_APP_INSTALLATION_ID',
  'ORB_GITHUB_APP_PRIVATE_KEY',
  'ORB_CI_READ_TOKEN',
  'ORB_VPS_MCP_TOKEN',
  'ORB_CI_REPOSITORIES',
  'ORB_VPS_PORT',
] as const;

async function request(url: URL, init: RequestInit, fetcher: typeof fetch) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let response: Response | undefined;
    try {
      response = await fetcher(url, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
      if (response.ok) return await response.json();
      await response.body?.cancel();
    } catch {
      // Report only the operation and HTTP status, never response content.
    }
    const status = response?.status;
    if (attempt === 2 || (status && status < 500 && status !== 429))
      throw new Error(
        `Infisical ${url.pathname}: ${status ? `HTTP ${status}` : 'connection failed'}`,
      );
    await delay(500 * (attempt + 1));
  }
}

export async function vpsEnvironment(
  env: NodeJS.ProcessEnv = process.env,
  fetcher: typeof fetch = fetch,
): Promise<NodeJS.ProcessEnv> {
  const provider = env.ORB_VPS_SECRET_PROVIDER || 'environment';
  if (provider === 'environment') return env;
  if (provider !== 'infisical') throw new Error('Invalid ORB_VPS_SECRET_PROVIDER');
  if (!env.INFISICAL_PROJECT_ID) throw new Error('Missing INFISICAL_PROJECT_ID');

  const origin = new URL(env.INFISICAL_API_URL || 'http://127.0.0.1:8093');
  if (
    origin.protocol !== 'http:' ||
    !['127.0.0.1', '[::1]', 'localhost'].includes(origin.hostname) ||
    origin.username ||
    origin.password
  )
    throw new Error('INFISICAL_API_URL must be a loopback HTTP URL');

  let token = env.INFISICAL_TOKEN;
  if (env.INFISICAL_CLIENT_ID || env.INFISICAL_CLIENT_SECRET) {
    if (!env.INFISICAL_CLIENT_ID || !env.INFISICAL_CLIENT_SECRET)
      throw new Error('Universal Auth requires INFISICAL_CLIENT_ID and INFISICAL_CLIENT_SECRET');
    const auth = await request(
      new URL('/api/v1/auth/universal-auth/login', origin),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: env.INFISICAL_CLIENT_ID,
          clientSecret: env.INFISICAL_CLIENT_SECRET,
        }),
      },
      fetcher,
    );
    token = typeof auth?.accessToken === 'string' ? auth.accessToken : undefined;
  }
  if (!token) throw new Error('Missing Infisical runtime authentication');

  const url = new URL('/api/v3/secrets/raw', origin);
  url.search = new URLSearchParams({
    workspaceId: env.INFISICAL_PROJECT_ID,
    environment: env.INFISICAL_ENV || 'prod',
    secretPath: env.INFISICAL_SECRET_PATH || '/orb',
    include_imports: 'false',
    recursive: 'false',
    expandSecretReferences: 'false',
  }).toString();
  const result = await request(
    url,
    {
      headers: { Authorization: 'Bearer ' + token },
    },
    fetcher,
  );
  if (!Array.isArray(result?.secrets)) throw new Error('Invalid Infisical secret list');

  // In Infisical mode, an absent secret must not silently resolve to stale local credentials.
  const config: NodeJS.ProcessEnv = { ORB_VPS_PORT: env.ORB_VPS_PORT };
  for (const secret of result.secrets) {
    if (keys.includes(secret?.secretKey) && typeof secret.secretValue === 'string')
      config[secret.secretKey] = secret.secretValue;
  }
  return config;
}
