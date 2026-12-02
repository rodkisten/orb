import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";

test("real Chrome worker over private pipes", { timeout: 60000 }, async () => {
  const child = spawn(process.execPath, ["worker.mjs"], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exited = once(child, "exit");
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  let sequence = 0;
  const call = async (operation, params) => {
    const requestId = String(++sequence);
    child.stdin.write(
      JSON.stringify({ requestId, request: { operation, params } }) + "\n",
    );
    const line = await lines.next();
    assert.equal(line.done, false);
    const reply = JSON.parse(line.value);
    assert.equal(reply.requestId, requestId);
    assert.equal(reply.ok, true);
    return reply;
  };
  try {
    const { result: id } = await call("create", {});
    await call("fixture", {
      id,
      html: '<button onclick="console.log(123)">Orb</button>',
    });
    await call("click", { id, selector: "button" });
    assert.match((await call("snapshot", { id })).result, /Orb/);
    assert.ok(
      (await call("console", { id })).result.some(
        (entry) => entry.text === "123",
      ),
    );
    const screenshot = await call("screenshot", { id });
    assert.equal(screenshot.mimeType, "image/png");
    assert.equal(
      Buffer.from(screenshot.data, "base64").subarray(1, 4).toString(),
      "PNG",
    );
    await call("close", { id });
    child.stdin.end();
    assert.deepEqual(await exited, [0, null]);
  } finally {
    child.stdin.destroy();
    child.kill();
    await lines.return();
  }
});
