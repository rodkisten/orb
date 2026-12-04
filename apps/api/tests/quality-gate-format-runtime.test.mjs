import assert from "node:assert/strict";
import { test } from "node:test";
import { candidateFormatGate } from "../src/mcp/quality-gate-runtime.ts";

const sha = "a".repeat(40), repo = "rodkisten/orb";
const id = "44444444-4444-4444-8444-444444444444";
const config = "version: 1\nextends: orb:typescript/pnpm\n";
const api = async (path) => {
  if (path.startsWith("/git/commits/")) return {tree:{sha}};
  if (path.startsWith("/git/trees/")) return {tree:[{path:".orb.yml",type:"blob",mode:"100644",sha}]};
  return {encoding:"base64",size:config.length,content:btoa(config)};
};
const mockDb = () => {
  const rows = new Map();
  return {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            first: async () => rows.get(args[0]) ?? null,
            run: async () => {
              if (sql.startsWith("INSERT")) {
                if (!rows.has(args[0])) rows.set(args[0], {
                  digest:args[1], commit_sha:args[2], jobs_json:args[3],
                });
              }
              return {meta:{changes:1}};
            },
          };
        },
      };
    },
  };
};
test("format gate schedules exactly once, returns scoped changes, and verifies cleanup", async () => {
  const oldFetch = globalThis.fetch;
  let state = "running", submissions = 0, payload = JSON.stringify([{path:"src/main.ts",content:"const x = 1;\n"}]);
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    if (path === "/jobs/idempotent") {
      submissions++;
      const {idempotencyKey, ...requested} = JSON.parse(options.body);
      assert.match(idempotencyKey, /^[a-f0-9]{64}$/);
      assert.deepEqual(requested, {repository:repo,sha,task:"format-diff"});
      return new Response(JSON.stringify({id}), {status:202});
    }
    assert.equal(path, "/jobs/" + id);
    return new Response(JSON.stringify({
      id,repository:repo,sha,task:"format-diff",state,
      result:state==="succeeded" ? {
        status:"succeeded",exitCode:0,cleanupConfirmed:true,formatPayload:payload,
      } : null,
    }), {status:200});
  };
  const input = {
    api,db:mockDb(),repository:repo,sha,
    runner:{ORB_RUNNER_URL:"https://runner.example.test",ORB_RUNNER_TOKEN:"x".repeat(32)},
    operationKey:"stable-op",digest:"digest",authorizedPaths:["src/main.ts"],
  };
  try {
    assert.equal((await candidateFormatGate(input)).state,"pending");
    assert.equal(submissions,1);
    state="succeeded";
    const updated = await candidateFormatGate(input);
    assert.equal(updated.state,"changes");
    assert.deepEqual(updated.changes,[{path:"src/main.ts",content:"const x = 1;\n"}]);
    assert.equal(submissions,1);
    payload=JSON.stringify([{path:"src/other.ts",content:"secret"}]);
    await assert.rejects(candidateFormatGate(input),/FORMAT_UNAUTHORIZED_PATH/);
  } finally {
    globalThis.fetch=oldFetch;
  }
});

test("format gate fails closed when cleanup is unconfirmed", async () => {
  const oldFetch=globalThis.fetch;
  globalThis.fetch=async (_url, options) => new Response(JSON.stringify(options.method==="POST"
    ? {id}
    : {id,repository:repo,sha,task:"format-diff",state:"succeeded",
       result:{status:"succeeded",exitCode:0,cleanupConfirmed:false,formatPayload:"[]"}}),
    {status:200});
  try {
    const result=await candidateFormatGate({
      api,db:mockDb(),repository:repo,sha,
      runner:{ORB_RUNNER_URL:"https://runner.example.test",ORB_RUNNER_TOKEN:"x".repeat(32)},
      operationKey:"stable-op",digest:"digest",authorizedPaths:["src/main.ts"],
    });
    assert.equal(result.state,"failed");
  } finally {
    globalThis.fetch=oldFetch;
  }
});
