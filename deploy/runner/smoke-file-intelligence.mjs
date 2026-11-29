import assert from "node:assert/strict";
const base = new URL(process.env.ORB_API_URL ?? "https://api.orb.migos.club");
assert.equal(base.protocol, "https:");
assert.equal(base.username + base.password, "");
const [repository, path, ref = "main"] = process.argv.slice(2);
assert.ok(
  repository && path,
  "Usage: node smoke-file-intelligence.mjs owner/repo path [ref]",
);
const id = process.env.CF_ACCESS_CLIENT_ID;
const secret = process.env.CF_ACCESS_CLIENT_SECRET;
assert.ok(id && secret, "Cloudflare Access service credentials required");
const headers = {
  "Content-Type": "application/json",
  "CF-Access-Client-Id": id,
  "CF-Access-Client-Secret": secret,
};
const body = JSON.stringify({ repository, path, ref, depth: 2, limit: 1 });
let sha;
let failures = 0;
for (const operation of [
  "context",
  "history",
  "impact",
  "dependencies",
  "dependents",
  "tests",
  "related",
]) {
  const started = Date.now();
  try {
    const response = await fetch(new URL("/v1/files/" + operation, base), {
      method: "POST",
      headers,
      body: sha
        ? JSON.stringify({ repository, path, ref: sha, depth: 2, limit: 1 })
        : body,
      redirect: "manual",
      signal: AbortSignal.timeout(120000),
    });
    assert.equal(response.status, 200, "HTTP status");
    const data = await response.json();
    assert.match(data.sha, /^[a-f0-9]{40}$/);
    sha ??= data.sha;
    assert.equal(data.sha, sha);
    assert.equal(data.path, path);
    if (operation === "context")
      assert.ok(
        Array.isArray(data.staticAnalysis?.dependencies),
        "Runner index unavailable",
      );
    if (operation === "history") assert.ok(Array.isArray(data.commits));
    if (operation === "impact") assert.ok(Array.isArray(data.affectedFiles));
    if (["dependencies", "dependents", "tests"].includes(operation)) {
      assert.ok(Array.isArray(data.items));
      assert.equal(data.sections.history.status, "not_requested");
    }
    if (operation === "related")
      assert.ok(Array.isArray(data.items?.rankedFiles));
    console.log(
      JSON.stringify({
        operation,
        ok: true,
        ms: Date.now() - started,
        cacheHit: data.cacheHit ?? data.staticAnalysis?.cached ?? null,
      }),
    );
  } catch (error) {
    failures++;
    console.error(
      JSON.stringify({
        operation,
        ok: false,
        ms: Date.now() - started,
        error: error.message,
      }),
    );
  }
}
process.exitCode = failures ? 1 : 0;
