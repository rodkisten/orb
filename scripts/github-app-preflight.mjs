import { createSign } from "node:crypto";

function positiveInteger(value, name) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0)
    throw new Error("Invalid " + name);
  return parsed;
}

function createAppJwt(appId, privateKey) {
  if (!privateKey?.trim()) throw new Error("Missing GitHub App private key");
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = [
    encode({ alg: "RS256", typ: "JWT" }),
    encode({ iss: String(appId), iat: now - 60, exp: now + 540 }),
  ].join(".");
  let signature;
  try {
    signature = createSign("RSA-SHA256")
      .update(unsigned)
      .sign(privateKey.replace(/\\n/g, "\n").trim(), "base64url");
  } catch {
    throw new Error("Invalid GitHub App private key");
  }
  return unsigned + "." + signature;
}

async function githubJson(fetcher, path, jwt) {
  const response = await fetcher("https://api.github.com" + path, {
    headers: {
      Authorization: "Bearer " + jwt,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "orb-api-deploy",
    },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok)
    throw Object.assign(
      new Error("GitHub App preflight failed (" + response.status + ")"),
      {
        status: response.status,
      },
    );
  return response.json();
}

export async function validateGitHubAppCredentials(
  env,
  { fetcher = fetch } = {},
) {
  const appId = positiveInteger(env.ORB_GITHUB_APP_ID, "GitHub App ID");
  const installationId = positiveInteger(
    env.ORB_GITHUB_APP_INSTALLATION_ID,
    "GitHub installation ID",
  );
  const jwt = createAppJwt(appId, env.ORB_GITHUB_APP_PRIVATE_KEY);

  const app = await githubJson(fetcher, "/app", jwt);
  if (app.id !== appId)
    throw new Error("GitHub App ID does not match the supplied private key");

  let installation;
  try {
    installation = await githubJson(
      fetcher,
      "/app/installations/" + installationId,
      jwt,
    );
  } catch (error) {
    if (error?.status === 404)
      throw new Error(
        "GitHub installation ID does not belong to the authenticated App",
      );
    throw error;
  }

  if (installation.id !== installationId || installation.app_id !== appId)
    throw new Error("GitHub App installation metadata is inconsistent");

  return {
    appId,
    appSlug: typeof app.slug === "string" && app.slug ? app.slug : "unknown",
    installationId,
    account:
      typeof installation.account?.login === "string"
        ? installation.account.login
        : "unknown",
  };
}
