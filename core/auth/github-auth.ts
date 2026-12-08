import { githubFetch, type GithubTransport } from "../github/github-client";
import { importPKCS8, SignJWT } from "jose";

// Wrap an RSA PKCS#1 DER key in the standard PKCS#8 PrivateKeyInfo envelope.
function normalizePrivateKey(pem: string): string {
  if (!pem.includes("BEGIN RSA PRIVATE KEY")) return pem;
  const der = Uint8Array.from(
    atob(
      pem.replace(
        /-----BEGIN RSA PRIVATE KEY-----|-----END RSA PRIVATE KEY-----|\s/g,
        "",
      ),
    ),
    (char) => char.charCodeAt(0),
  );
  function tlv(tag: number, bytes: Uint8Array): Uint8Array {
    const length: number[] = [];
    let remaining = bytes.length;
    while (remaining > 0) {
      length.unshift(remaining % 256);
      remaining = Math.floor(remaining / 256);
    }
    const header =
      bytes.length < 128
        ? [tag, bytes.length]
        : [tag, 128 + length.length, ...length];
    return Uint8Array.from([...header, ...bytes]);
  }
  const algorithm = [
    0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01,
    0x01, 0x05, 0x00,
  ];
  const wrapped = tlv(
    0x30,
    Uint8Array.from([0x02, 0x01, 0x00, ...algorithm, ...tlv(0x04, der)]),
  );
  const base64 = btoa(
    Array.from(wrapped, (byte) => String.fromCharCode(byte)).join(""),
  );
  return (
    "-----BEGIN PRIVATE KEY-----\n" + base64 + "\n-----END PRIVATE KEY-----"
  );
}

export type GitHubCredentials = {
  ORB_GITHUB_APP_ID?: string;
  ORB_GITHUB_APP_PRIVATE_KEY?: string;
  ORB_GITHUB_APP_INSTALLATION_ID?: string;
  ORB_CI_READ_TOKEN?: string;
};

export function githubAuthMode(
  env: GitHubCredentials,
): "app" | "token" | "unconfigured" {
  if (
    env.ORB_GITHUB_APP_ID &&
    env.ORB_GITHUB_APP_PRIVATE_KEY &&
    env.ORB_GITHUB_APP_INSTALLATION_ID
  )
    return "app";
  return env.ORB_CI_READ_TOKEN ? "token" : "unconfigured";
}

type InstallationToken = { token: string; expiresAt: number };

const installationTokens = new Map<string, InstallationToken>();
const pendingTokens = new Map<string, Promise<InstallationToken>>();

export interface GithubAuthDependencies {
  transport: GithubTransport;
  observe?: (started: number, status: number | null, operation: string) => void;
}

export async function githubToken(
  env: GitHubCredentials,
  dependencies: GithubAuthDependencies,
): Promise<string> {
  const started = performance.now();
  let operation = "direct";
  let status: number | null = null;
  try {
    const token = await resolveGitHubToken(env, dependencies, (value) => {
      operation = value;
    });
    status = 200;
    return token;
  } finally {
    dependencies.observe?.(started, status, operation);
  }
}

async function resolveGitHubToken(
  env: GitHubCredentials,
  dependencies: GithubAuthDependencies,
  classify: (operation: string) => void,
): Promise<string> {
  if (githubAuthMode(env) !== "app")
    return requestGitHubToken(env, dependencies).then((value) => value.token);
  classify("miss");
  const identity = JSON.stringify([
    env.ORB_GITHUB_APP_ID,
    env.ORB_GITHUB_APP_INSTALLATION_ID,
    env.ORB_GITHUB_APP_PRIVATE_KEY,
  ]);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(identity),
  );
  const key = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const now = Date.now();
  for (const [id, value] of installationTokens)
    if (value.expiresAt <= now + 60_000) installationTokens.delete(id);
  const cached = installationTokens.get(key);
  if (cached) {
    classify("hit");
    return cached.token;
  }
  const pending = pendingTokens.get(key);
  if (pending) {
    classify("pending");
    return (await pending).token;
  }
  const task = requestGitHubToken(env, dependencies);
  pendingTokens.set(key, task);
  try {
    const value = await task;
    if (value.expiresAt > Date.now() + 60_000) {
      installationTokens.set(key, value);
      if (installationTokens.size > 32) {
        const oldest = installationTokens.keys().next().value;
        if (oldest !== undefined) installationTokens.delete(oldest);
      }
    }
    return value.token;
  } finally {
    pendingTokens.delete(key);
  }
}

async function requestGitHubToken(
  env: GitHubCredentials,
  dependencies: GithubAuthDependencies,
): Promise<InstallationToken> {
  const mode = githubAuthMode(env);
  if (mode === "app") {
    let stage = "installation_id";
    try {
      const installationId = Number(env.ORB_GITHUB_APP_INSTALLATION_ID);
      if (!Number.isSafeInteger(installationId) || installationId <= 0)
        throw Error("Invalid GitHub installation ID");
      stage = "private_key_import";
      const pem = env.ORB_GITHUB_APP_PRIVATE_KEY!.replace(/\\n/g, "\n").trim();
      const pkcs8 = normalizePrivateKey(pem);
      const key = await importPKCS8(pkcs8, "RS256");
      stage = "app_jwt_sign";
      const now = Math.floor(Date.now() / 1000);
      const jwt = await new SignJWT({})
        .setProtectedHeader({ alg: "RS256" })
        .setIssuer(env.ORB_GITHUB_APP_ID!.trim())
        .setIssuedAt(now - 60)
        .setExpirationTime(now + 540)
        .sign(key);
      stage = "installation_token";
      const response = await githubFetch(
        dependencies.transport,
        `https://api.github.com/app/installations/${installationId}/access_tokens`,
        {
          method: "POST",
          redirect: "manual",
          signal: AbortSignal.timeout(15000),
          body: "{}",
          headers: {
            Authorization: `Bearer ${jwt}`,
            Accept: "application/vnd.github+json",
            "Content-Type": "application/json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "orb-api",
          },
        },
      );
      if (!response.ok) {
        throw Object.assign(
          new Error("GitHub installation token request failed"),
          {
            status: response.status,
          },
        );
      }
      stage = "installation_token_decode";
      const result = (await response.json()) as {
        token?: unknown;
        expires_at?: unknown;
      };
      if (typeof result.token !== "string" || !result.token)
        throw Error("Invalid GitHub installation token response");
      return {
        token: result.token,
        expiresAt:
          typeof result.expires_at === "string"
            ? Date.parse(result.expires_at)
            : 0,
      };
    } catch (error) {
      const status =
        typeof error === "object" &&
        error !== null &&
        "status" in error &&
        typeof error.status === "number"
          ? error.status
          : null;
      console.warn(
        JSON.stringify({
          component: "orb.github.auth",
          reason: "installation_token_failed",
          stage,
          status,
          // Classify runtime failures without logging URLs, headers or credentials.
          transportReason:
            error instanceof TypeError
              ? /illegal invocation/i.test(error.message)
                ? "illegal_invocation"
                : /redirect/i.test(error.message)
                  ? "redirect"
                  : /header/i.test(error.message)
                    ? "invalid_header"
                    : /network|fetch|connect|dns|tls/i.test(error.message)
                      ? "network_failure"
                      : /body|stream/i.test(error.message)
                        ? "request_body"
                        : "other_type_error"
              : null,
          errorType: error instanceof TypeError ? "TypeError" : "Error",
          pemFormat: /-----BEGIN (?:RSA )?PRIVATE KEY-----/.test(
            env.ORB_GITHUB_APP_PRIVATE_KEY!,
          ),
        }),
      );
      throw error;
    }
  }
  if (mode === "token") return { token: env.ORB_CI_READ_TOKEN!, expiresAt: 0 };
  console.warn(
    JSON.stringify({
      component: "orb.github.auth",
      reason: "missing_credentials",
      appIdPresent: !!env.ORB_GITHUB_APP_ID,
      installationIdPresent: !!env.ORB_GITHUB_APP_INSTALLATION_ID,
      privateKeyPresent: !!env.ORB_GITHUB_APP_PRIVATE_KEY,
    }),
  );
  throw Error("GitHub credentials unavailable");
}

export function actionsPermission(value: unknown): "read" | "write" | null {
  return value === "read" || value === "write" ? value : null;
}

export type GitHubAppDiagnostics = {
  mode: "app" | "token" | "unconfigured";
  configuredAppId?: string;
  configuredInstallationId?: number | null;
  authenticatedApp?: { id: number; slug: string; name: string };
  installations?: Array<{
    id: number;
    account: string;
    repositorySelection: string | null;
    suspended: boolean;
    actionsPermission: "read" | "write" | null;
  }>;
  configuredInstallationMatches?: boolean;
  appLookupStatus?: number;
  installationsLookupStatus?: number;
};

export async function githubAppDiagnostics(
  env: GitHubCredentials,
  dependencies: GithubAuthDependencies,
): Promise<GitHubAppDiagnostics> {
  const mode = githubAuthMode(env);
  if (mode !== "app") return { mode };

  const installationId = Number(env.ORB_GITHUB_APP_INSTALLATION_ID);
  const result: GitHubAppDiagnostics = {
    mode,
    configuredAppId: env.ORB_GITHUB_APP_ID?.trim(),
    configuredInstallationId:
      Number.isSafeInteger(installationId) && installationId > 0
        ? installationId
        : null,
  };

  const pem = env.ORB_GITHUB_APP_PRIVATE_KEY!.replace(/\\n/g, "\n").trim();
  const key = await importPKCS8(normalizePrivateKey(pem), "RS256");
  const now = Math.floor(Date.now() / 1000);
  const jwt = await new SignJWT({})
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(env.ORB_GITHUB_APP_ID!.trim())
    .setIssuedAt(now - 60)
    .setExpirationTime(now + 540)
    .sign(key);

  const headers = {
    Authorization: `Bearer ${jwt}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "orb-api",
  };

  const appResponse = await githubFetch(
    dependencies.transport,
    "https://api.github.com/app",
    {
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
    },
  );
  result.appLookupStatus = appResponse.status;
  if (appResponse.ok) {
    const app = (await appResponse.json()) as {
      id?: unknown;
      slug?: unknown;
      name?: unknown;
    };
    if (
      typeof app.id === "number" &&
      typeof app.slug === "string" &&
      typeof app.name === "string"
    )
      result.authenticatedApp = { id: app.id, slug: app.slug, name: app.name };
  }

  const installationsResponse = await githubFetch(
    dependencies.transport,
    "https://api.github.com/app/installations?per_page=100",
    { headers, redirect: "manual", signal: AbortSignal.timeout(15000) },
  );
  result.installationsLookupStatus = installationsResponse.status;
  if (installationsResponse.ok) {
    const installations = (await installationsResponse.json()) as Array<{
      id?: unknown;
      account?: { login?: unknown };
      repository_selection?: unknown;
      suspended_at?: unknown;
      permissions?: { actions?: unknown };
    }>;
    result.installations = installations
      .filter(
        (item) =>
          typeof item.id === "number" &&
          typeof item.account?.login === "string",
      )
      .map((item) => ({
        id: item.id as number,
        account: item.account!.login as string,
        repositorySelection:
          typeof item.repository_selection === "string"
            ? item.repository_selection
            : null,
        suspended: typeof item.suspended_at === "string",
        actionsPermission: actionsPermission(item.permissions?.actions),
      }));
    result.configuredInstallationMatches =
      result.configuredInstallationId !== null &&
      result.installations.some(
        (item) => item.id === result.configuredInstallationId,
      );
  }

  return result;
}
