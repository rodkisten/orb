import assert from "node:assert/strict";
import { BrowserController } from "./controller.mjs";
import { dispatch } from "./protocol.mjs";

const controller = new BrowserController();
const id = await controller.create();
try {
  await assert.rejects(controller.create(), /capacity/);
  await controller.fixture(
    id,
    '<h1>ORBrowser</h1><input aria-label="Name"><button onclick="console.log(document.querySelector(\'input\').value)">Test</button>',
  );
  await dispatch(controller, {
    operation: "fill",
    params: { id, selector: "input", value: "ready" },
  });
  await controller.click(id, "button");
  assert.match(await controller.snapshot(id), /ORBrowser/);
  assert.ok(
    (await controller.console(id)).some((entry) => entry.text === "ready"),
  );
  assert.ok((await controller.screenshot(id)).length > 0);
  assert.throws(() => controller.snapshot("invalid"), /Unknown/);
  console.log(
    JSON.stringify({
      healthy: true,
      dom: true,
      console: true,
      screenshot: true,
      isolation: true,
    }),
  );
} finally {
  await controller.close(id);
}
assert.throws(() => controller.snapshot(id), /Unknown/);
const expiring = new BrowserController({ ttlMs: 100 });
const expiredId = await expiring.create();
await new Promise((resolve) => setTimeout(resolve, 300));
assert.throws(() => expiring.snapshot(expiredId), /Unknown or closing/);
