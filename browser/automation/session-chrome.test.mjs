import test from "node:test";
import assert from "node:assert/strict";

import { chromium } from "playwright";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createSessionClient } from "./session-client.mjs";

import { startSessionService } from "./session-service.mjs";

test(
  "real Chrome retains session across socket requests",
  { timeout: 60000 },
  async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "prisma-chrome-"));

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
    });

    try {
      const client = createSessionClient({ path });
      const { id } = await client.create();

      const page = context.pages()[0];

      await page.setContent(
        '<input aria-label="Name">' + "<button>Prisma</button>",
      );

      await client.run(id, {
        action: "fill",
        selector: "input",
        value: "Rod",
      });

      const second = createSessionClient({ path });

      const result = await second.run(id, {
        action: "snapshot",
      });

      assert.match(result.snapshot, /Prisma/);
      assert.match(result.snapshot, /Rod/);

      assert.equal(context.pages().length, 1);

      await second.takeover(id);

      assert.equal(page.isClosed(), false);
      assert.equal((await client.list()).length, 0);
    } finally {
      await service.close();
      await context.close();
    }
  },
);
