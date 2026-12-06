import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { deflateRawSync } from "node:zlib";

import {
  extractProvenanceZip,
  readBoundedStream,
} from "../src/mcp/delivery-archive.ts";

import {
  artifactStorageUrl,
  readDeploymentArtifact,
} from "../src/mcp/delivery-artifact.ts";

const target = {
  repository: "rodkisten/orb",
  sha: "a".repeat(40),
  branch: "main",
  ci: { workflowId: 1, runId: 2, attempt: 1 },
  deploy: { workflow: "deploy.yml", runId: 3, attempt: 1 },
};

const proof = { version: 1, ...target };
const content = Buffer.from(JSON.stringify(proof));

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zip({
  data = content,
  name = "deployment-provenance.json",
  method = 8,
  descriptor = false,
} = {}) {
  const filename = Buffer.from(name);
  const packed = method === 8 ? deflateRawSync(data) : data;
  const checksum = crc32(data);
  const flags = descriptor ? 8 : 0;

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(flags, 6);
  local.writeUInt16LE(method, 8);
  local.writeUInt16LE(filename.length, 26);

  if (!descriptor) {
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
  }

  const trailer = Buffer.alloc(descriptor ? 16 : 0);

  if (descriptor) {
    trailer.writeUInt32LE(0x08074b50, 0);
    trailer.writeUInt32LE(checksum, 4);
    trailer.writeUInt32LE(packed.length, 8);
    trailer.writeUInt32LE(data.length, 12);
  }

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(flags, 8);
  central.writeUInt16LE(method, 10);
  central.writeUInt32LE(checksum, 16);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(filename.length, 28);

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + filename.length, 12);
  end.writeUInt32LE(
    local.length + filename.length + packed.length + trailer.length,
    16,
  );

  return Buffer.concat([
    local,
    filename,
    packed,
    trailer,
    central,
    filename,
    end,
  ]);
}

test("extracts deflated provenance", async () => {
  assert.deepEqual(Buffer.from(await extractProvenanceZip(zip())), content);
});

test("extracts stored provenance", async () => {
  assert.deepEqual(
    Buffer.from(await extractProvenanceZip(zip({ method: 0 }))),
    content,
  );
});

test("supports streaming ZIP data descriptors", async () => {
  assert.deepEqual(
    Buffer.from(await extractProvenanceZip(zip({ descriptor: true }))),
    content,
  );
});

test("rejects traversal entries", async () => {
  await assert.rejects(
    extractProvenanceZip(zip({ name: "../deployment-provenance.json" })),
  );
});

test("rejects oversized expanded content", async () => {
  await assert.rejects(
    extractProvenanceZip(zip({ data: Buffer.alloc(100000) })),
  );
});

test("rejects truncated archives", async () => {
  await assert.rejects(extractProvenanceZip(zip().subarray(0, 40)));
});

test("rejects corrupt stored data", async () => {
  const bytes = zip({ method: 0 });
  bytes[30 + "deployment-provenance.json".length] ^= 1;
  await assert.rejects(extractProvenanceZip(bytes));
});

test("rejects multi-entry archive metadata", async () => {
  const bytes = zip();
  bytes.writeUInt16LE(2, bytes.length - 12);
  await assert.rejects(extractProvenanceZip(bytes));
});

test("rejects oversized response streams", async () => {
  await assert.rejects(
    readBoundedStream(new Response("123456").body, 5),
    /ARCHIVE_LIMIT_EXCEEDED/,
  );
});

test("accepts recognized HTTPS artifact storage", () => {
  assert.equal(
    artifactStorageUrl("https://example.blob.core.windows.net/a").hostname,
    "example.blob.core.windows.net",
  );
});

for (const url of [
  "http://example.blob.core.windows.net/a",
  "https://example.com/a",
  "https://example.blob.core.windows.net.evil.com/a",
  "https://user@example.blob.core.windows.net/a",
  "https://example.blob.core.windows.net:444/a",
]) {
  test(`rejects unsafe redirect ${url}`, () => {
    assert.throws(() => artifactStorageUrl(url));
  });
}

function fixture({
  archive = zip(),
  digest,
  location = "https://example.blob.core.windows.net/archive?sig=test",
} = {}) {
  const calls = [];
  const hash =
    digest ?? "sha256:" + createHash("sha256").update(archive).digest("hex");

  const api = async (url, init) => {
    calls.push({ url, init, type: "api" });

    if (url.includes("/artifacts?")) {
      return Response.json({
        total_count: 1,
        artifacts: [
          {
            id: 4,
            name: "orb-deploy-provenance-3-1",
            expired: false,
            size_in_bytes: archive.length,
            digest: hash,
            workflow_run: { id: 3 },
          },
        ],
      });
    }

    return new Response(null, {
      status: 302,
      headers: { Location: location },
    });
  };

  const storage = async (url, init) => {
    calls.push({ url, init, type: "storage" });
    return new Response(archive);
  };

  return { calls, api, storage };
}

test("reads authenticated artifact end to end", async () => {
  const f = fixture();

  const result = await readDeploymentArtifact(
    target,
    "secret-token",
    f.api,
    f.storage,
  );

  assert.equal(result.confirmed, true);
  assert.deepEqual(result.evidence, proof);
  assert.equal(f.calls.length, 3);

  for (const call of f.calls.filter((c) => c.type === "api")) {
    assert.equal(
      new Headers(call.init.headers).get("authorization"),
      "Bearer secret-token",
    );
  }

  const storage = f.calls.at(-1);
  assert.equal(new Headers(storage.init.headers).get("authorization"), null);
  assert.equal(storage.init.redirect, "manual");
});

test("rejects mismatched artifact digest", async () => {
  const f = fixture({ digest: "sha256:" + "0".repeat(64) });

  const result = await readDeploymentArtifact(
    target,
    "secret-token",
    f.api,
    f.storage,
  );

  assert.equal(result.confirmed, false);
  assert.equal(result.reason, "ARTIFACT_INTEGRITY_MISMATCH");
});

test("never follows unrecognized storage redirects", async () => {
  const f = fixture({ location: "https://example.com/archive" });

  const result = await readDeploymentArtifact(
    target,
    "secret-token",
    f.api,
    f.storage,
  );

  assert.equal(result.confirmed, false);
  assert.equal(f.calls.length, 2);
});

test("rejects provenance from another commit", async () => {
  const f = fixture({
    archive: zip({
      data: Buffer.from(
        JSON.stringify({
          ...proof,
          sha: "b".repeat(40),
        }),
      ),
    }),
  });

  const result = await readDeploymentArtifact(
    target,
    "secret-token",
    f.api,
    f.storage,
  );

  assert.equal(result.confirmed, false);
  assert.equal(result.reason, "PROVENANCE_IDENTITY_MISMATCH");
});

test("transport errors do not expose credentials", async () => {
  const result = await readDeploymentArtifact(
    target,
    "secret-token",
    async () => {
      throw new Error("secret-token");
    },
  );

  assert.equal(result.confirmed, false);
  assert.ok(!JSON.stringify(result).includes("secret-token"));
});
