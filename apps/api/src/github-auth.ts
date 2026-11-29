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

export async function githubToken(env: GitHubCredentials): Promise<string> {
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
      const response = await fetch(
        `https://api.github.com/app/installations/${installationId}/access_tokens`,
        {
          method: "POST",
          redirect: "manual",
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
      const result = (await response.json()) as { token?: unknown };
      if (typeof result.token !== "string" || !result.token)
        throw Error("Invalid GitHub installation token response");
      return result.token;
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
  if (mode === "token") return env.ORB_CI_READ_TOKEN!;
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
