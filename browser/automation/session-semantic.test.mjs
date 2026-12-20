import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startSessionService } from "./session-service.mjs";

import { createSessionClient } from "./session-client.mjs";

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "prisma-semantic-"));

  t.after(() =>
    rm(directory, {
      recursive: true,
      force: true,
    }),
  );

  const browser = await chromium.launch({
    executablePath:
      process.env.ORB_BROWSER_EXECUTABLE || chromium.executablePath(),
    chromiumSandbox: true,
    headless: true,
  });

  t.after(() => browser.close());

  const context = await browser.newContext();
  const path = join(directory, "sessions.sock");

  const service = await startSessionService({
    context,
    path,
    memoryPath: ":memory:",
  });

  t.after(() => service.close());

  const client = createSessionClient({ path });
  const { id } = await client.create();
  const page = context.pages()[0];

  await page.setContent(
    "<button onclick=\"this.textContent='Done'\">" + "Prisma</button>",
  );

  return { client, id, page };
}

test("semantic references execute on owned elements", async (t) => {
  const { client, id, page } = await fixture(t);

  const snapshot = await client.snapshot(id);

  assert.equal(snapshot.elements[0].name, "Prisma");

  await client.run(id, {
    action: "click",
    ref: snapshot.elements[0].ref,
    token: snapshot.token,
  });

  assert.equal(await page.locator("button").textContent(), "Done");

  assert.equal((await client.history(id)).length, 1);
});

test("replaced DOM elements invalidate references", async (t) => {
  const { client, id, page } = await fixture(t);

  const snapshot = await client.snapshot(id);

  await page.setContent("<button>Replacement</button>");

  await assert.rejects(
    client.run(id, {
      action: "click",
      ref: snapshot.elements[0].ref,
      token: snapshot.token,
    }),
    { code: "STALE_REFERENCE" },
  );
});

test("new snapshots invalidate previous tokens", async (t) => {
  const { client, id } = await fixture(t);

  const first = await client.snapshot(id);
  const second = await client.snapshot(id);

  assert.equal(first.version, second.version);
  assert.notEqual(first.token, second.token);

  await assert.rejects(
    client.run(id, {
      action: "click",
      ref: first.elements[0].ref,
      token: first.token,
    }),
    { code: "STALE_REFERENCE" },
  );
});

test("structural snapshots never persist element names", async (t) => {
  const { client, id } = await fixture(t);

  await client.snapshot(id);

  const history = await client.history(id);

  assert.equal(JSON.stringify(history).includes("Prisma"), false);
});
