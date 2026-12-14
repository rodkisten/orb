import assert from "node:assert/strict";
import { test } from "node:test";

import { mkdtemp, cp, rm, readFile } from "node:fs/promises";

import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const files = ["result.mjs", "result.d.mts", "http.mjs", "http.d.mts"];

for (const service of ["runner-core", "host-agent"]) {
  const source = new URL(
    `../../packages/${service}/src/protocol/`,
    import.meta.url,
  );

  test(`${service}: distributed protocol matches canonical source`, async () => {
    for (const file of files) {
      const canonical = await readFile(new URL(file, import.meta.url));

      const distributed = await readFile(new URL(file, source));

      assert.deepEqual(
        distributed,
        canonical,
        `${service}/${file} differs from canonical source`,
      );
    }
  });

  test(`${service}: standalone protocol resolves without monorepo`, async () => {
    const directory = await mkdtemp(join(tmpdir(), `orb-${service}-protocol-`));

    try {
      const target = join(directory, "src", "protocol");

      await cp(source, target, { recursive: true });

      const module = await import(pathToFileURL(join(target, "http.mjs")).href);

      assert.equal(typeof module.createProtocolReply, "function");

      const result = module.adaptHttpResponse({
        statusCode: 202,
        payload: { id: "job-1" },
        requestId: "request-1",
        traceId: "trace-1",
      });

      assert.equal(result.status, "queued");
      assert.equal(result.resumeRequired, true);
    } finally {
      await rm(directory, {
        recursive: true,
        force: true,
      });
    }
  });
}
