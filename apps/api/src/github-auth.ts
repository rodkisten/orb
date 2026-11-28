import { createPrivateKey } from "node:crypto";
import { importPKCS8, SignJWT } from "jose";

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
      const pkcs8 = pem.includes("BEGIN RSA PRIVATE KEY")
        ? createPrivateKey(pem).export({ type: "pkcs8", format: "pem" }).toString()
        : pem;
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
          redirect: "error",
          headers: {
            Authorization: `Bearer ${jwt}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "orb-api",
          },
        },
      );
      if (!response.ok) {
        throw Object.assign(new Error("GitHub installation token request failed"), {
          status: response.status,
        });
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
