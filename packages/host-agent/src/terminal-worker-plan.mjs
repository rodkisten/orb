const keys = {
  hmac: "MANAGE_TERMINAL_GATEWAY_SECRET",
  id: "MANAGE_TERMINAL_ACCESS_CLIENT_ID",
  secret: "MANAGE_TERMINAL_ACCESS_CLIENT_SECRET",
  url: "MANAGE_TERMINAL_GATEWAY_URL",
  vms: "MANAGE_TERMINAL_VMS",
};
const origin = "https://terminal.migos.club";
const endpoint =
  "https://api.cloudflare.com/client/v4/accounts/549830258550a5d0ada2e37040751904/workers/scripts/photointel-manage";

export const vaultKeys = [keys.hmac, keys.id, keys.secret];

export function prepareWorkerBindings(values, localHmac, targets) {
  if (
    !/^[a-f0-9]{64}$/i.test(localHmac ?? "") ||
    values?.[keys.hmac] !== localHmac ||
    ![values[keys.id], values[keys.secret]].every(
      (v) => typeof v === "string" && /^[\x21-\x7e]+$/.test(v),
    )
  )
    throw new Error("Incomplete or mismatching terminal credentials");
  // First cutover is restricted to the locally verified kvm4 target.
  if (!Array.isArray(targets) || targets.length !== 1)
    throw new Error("Unexpected target inventory");
  const vm = targets[0];
  if (
    vm?.id !== "kvm4" ||
    vm.username !== "rod" ||
    vm.host !== "127.0.0.1" ||
    vm.port !== 22 ||
    !/^SHA256:[A-Za-z0-9+/]{43}=?$/.test(vm.hostKeySha256 ?? "")
  )
    throw new Error("Unexpected target configuration");
  return {
    [keys.hmac]: localHmac,
    [keys.id]: values[keys.id],
    [keys.secret]: values[keys.secret],
    [keys.url]: origin,
    [keys.vms]: JSON.stringify([
      {
        id: vm.id,
        label:
          typeof vm.label === "string" &&
          vm.label.trim() &&
          vm.label.length <= 80
            ? vm.label
            : "KVM4",
        host: vm.host,
        port: vm.port,
        username: vm.username,
        hostKeySha256: vm.hostKeySha256,
      },
    ]),
  };
}

export async function probeTerminalEdge(bindings, fetcher = fetch) {
  const options = { redirect: "manual", signal: AbortSignal.timeout(10000) };
  try {
    const unauthorized = await fetcher(origin + "/health", options);
    const status = unauthorized.status;
    const location = unauthorized.headers.get("Location");
    await unauthorized.body?.cancel().catch(() => {});
    if (![401, 403].includes(status)) {
      const dest = location ? new URL(location, origin) : null;
      if (
        ![302, 303, 307, 308].includes(status) ||
        !dest ||
        dest.protocol !== "https:" ||
        !(
          dest.hostname === "photointel.cloudflareaccess.com" ||
          (dest.origin === origin &&
            dest.pathname.startsWith("/cdn-cgi/access/"))
        )
      )
        throw new Error("Unauthenticated origin not denied");
    }
    const authenticated = await fetcher(origin + "/health", {
      ...options,
      signal: AbortSignal.timeout(10000),
      headers: {
        "CF-Access-Client-Id": bindings[keys.id],
        "CF-Access-Client-Secret": bindings[keys.secret],
      },
    });
    if (authenticated.status !== 200) {
      await authenticated.body?.cancel().catch(() => {});
      throw new Error("Authenticated health failed");
    }
    // A health response is tiny. Bound the streamed bytes even without a length.
    const reader = authenticated.body?.getReader();
    if (!reader) throw new Error("Missing health body");
    let total = 0;
    const buffer = [];
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > 1024) throw new Error("Unexpected health body");
        buffer.push(Buffer.from(value));
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    const body = JSON.parse(Buffer.concat(buffer).toString("utf8"));
    if (body?.status !== "ok" || body.gateway !== "node-ssh2")
      throw new Error("Wrong gateway");
    return true;
  } catch {
    throw new Error("Terminal edge verification failed");
  }
}

export function terminalWorkerApi({ apiToken, fetcher = fetch }) {
  if (!apiToken || typeof apiToken !== "string")
    throw new Error("Missing Worker API identity");
  async function request(path, method, body) {
    try {
      const response = await fetcher(endpoint + path, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: "Bearer " + apiToken,
          "Content-Type":
            method === "PATCH"
              ? "application/merge-patch+json"
              : "application/json",
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new Error("Unexpected HTTP status");
      }
      const data = await response.json();
      if (data?.success !== true)
        throw new Error("Cloudflare rejected request");
      return data.result;
    } catch {
      throw new Error("Worker API request failed");
    }
  }
  async function inventory() {
    const deployments = await request("/deployments", "GET");
    const current = deployments?.deployments?.[0];
    if (
      typeof current?.id !== "string" ||
      current.versions?.length !== 1 ||
      current.versions[0].percentage !== 100 ||
      typeof current.versions[0].version_id !== "string"
    )
      throw new Error("Worker deployment not stable");
    const bindings = await request("/secrets", "GET");
    if (!Array.isArray(bindings))
      throw new Error("Worker binding inventory invalid");
    return {
      deploymentId: current.id,
      versionId: current.versions[0].version_id,
      present: Object.values(keys).filter((key) =>
        bindings.some((binding) => binding?.name === key),
      ),
    };
  }
  return {
    inventory,
    async apply(bindings, expectedDeploymentId) {
      // Only a single bulk update of the five fixed bindings; no arbitrary,
      // individual or deletion operations. A lost response is never retried.
      const names = Object.values(keys);
      if (
        Object.keys(bindings).length !== names.length ||
        names.some(
          (name) => typeof bindings[name] !== "string" || !bindings[name],
        )
      )
        throw new Error("Invalid binding set");
      const current = await inventory();
      if (current.deploymentId !== expectedDeploymentId)
        throw new Error("Deployment changed; reconcile");
      const secrets = Object.fromEntries(
        names.map((name) => [
          name,
          { name, type: "secret_text", text: bindings[name] },
        ]),
      );
      await request("/secrets-bulk", "PATCH", { secrets });
      const after = await inventory();
      if (
        after.present.length !== names.length ||
        after.deploymentId === current.deploymentId ||
        after.versionId === current.versionId
      )
        throw new Error("Binding deployment not verified");
      return { previous: current, current: after };
    },
  };
}

// Smoke is mandatory before a Worker write; deployment IDs are non-secret
// rollback evidence, not a guarantee that an old credential remains usable.
export async function planWorkerCutover({
  vault,
  worker,
  readHmac,
  readTargets,
  smoke,
  probe = probeTerminalEdge,
  dryRun = true,
  expectedDeploymentId,
}) {
  let stage = "preflight";
  let previous;
  try {
    await vault.verifyScope();
    const bindings = prepareWorkerBindings(
      await vault.readFixed(vaultKeys),
      await readHmac(),
      await readTargets(),
    );
    previous = await worker.inventory();
    stage = "edge-health";
    if ((await probe(bindings)) !== true)
      throw new Error("Edge verification failed");
    if (dryRun)
      return {
        ok: true,
        dryRun: true,
        previous,
        actions: ["remote-pty-sftp-smoke", "bulk-worker-bindings"],
      };
    stage = "deployment-guard";
    if (!expectedDeploymentId || previous.deploymentId !== expectedDeploymentId)
      throw new Error("Deployment changed");
    stage = "remote-smoke";
    if (typeof smoke !== "function" || (await smoke(bindings)) !== true)
      throw new Error("Remote smoke required");
    stage = "worker-write";
    const result = await worker.apply(bindings, expectedDeploymentId);
    return { ok: true, ...result };
  } catch {
    return {
      ok: false,
      stage,
      ...(previous ? { previous } : {}),
      ...(stage === "worker-write" ? { reconciliationRequired: true } : {}),
    };
  }
}
