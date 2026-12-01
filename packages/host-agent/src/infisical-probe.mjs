const projectId = "29b995b4-85d7-4afc-9913-6480500f9a5a";

async function jsonRequest(url, init, fetcher) {
  const response = await fetcher(url, {
    ...init,
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });

  let body = null;
  try {
    body = await response.json();
  } catch {
    // Keep diagnostics structural. Never include response bodies in errors.
  }

  return { response, body };
}

export async function probeInfisicalCredentials(
  env,
  localApiUrl,
  { fetcher = fetch } = {},
) {
  const universalAuth = Boolean(
    env.INFISICAL_CLIENT_ID && env.INFISICAL_CLIENT_SECRET,
  );
  const tokenAuth = Boolean(env.INFISICAL_TOKEN);
  const configured = universalAuth || tokenAuth;
  const authMode = tokenAuth
    ? "token"
    : universalAuth
      ? "universal-auth"
      : "none";

  if (!configured)
    return {
      configured: false,
      authMode,
      localLogin: "missing_credentials",
      canReadOrbSecrets: false,
    };

  if (!localApiUrl)
    return {
      configured: true,
      authMode,
      localLogin: "local_api_unavailable",
      canReadOrbSecrets: false,
    };

  let token = env.INFISICAL_TOKEN;

  try {
    if (!token) {
      const { response, body } = await jsonRequest(
        new URL("/api/v1/auth/universal-auth/login", localApiUrl),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            clientId: env.INFISICAL_CLIENT_ID,
            clientSecret: env.INFISICAL_CLIENT_SECRET,
          }),
        },
        fetcher,
      );

      if (!response.ok)
        return {
          configured: true,
          authMode,
          localLogin: "failed",
          authStatus: response.status,
          canReadOrbSecrets: false,
        };

      token =
        typeof body?.accessToken === "string" && body.accessToken
          ? body.accessToken
          : null;

      if (!token)
        return {
          configured: true,
          authMode,
          localLogin: "empty_token",
          authStatus: response.status,
          canReadOrbSecrets: false,
        };
    }

    const url = new URL("/api/v3/secrets/raw", localApiUrl);
    url.search = new URLSearchParams({
      workspaceId: projectId,
      environment: "prod",
      secretPath: "/orb",
      include_imports: "false",
      recursive: "false",
      expandSecretReferences: "false",
    }).toString();

    const { response, body } = await jsonRequest(
      url,
      {
        headers: { Authorization: "Bearer " + token },
      },
      fetcher,
    );

    if (!response.ok)
      return {
        configured: true,
        authMode,
        localLogin: "succeeded",
        secretsStatus: response.status,
        canReadOrbSecrets: false,
      };

    const canReadOrbSecrets =
      Array.isArray(body?.secrets) &&
      body.secrets.some(
        (secret) =>
          secret?.secretKey === "ORB_GITHUB_APP_ID" &&
          typeof secret.secretValue === "string" &&
          secret.secretValue.length > 0,
      );

    return {
      configured: true,
      authMode,
      localLogin: "succeeded",
      secretsStatus: response.status,
      canReadOrbSecrets,
    };
  } catch {
    return {
      configured: true,
      authMode,
      localLogin: "failed",
      canReadOrbSecrets: false,
    };
  }
}
