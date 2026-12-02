import test from "node:test";
import assert from "node:assert/strict";
import { Readable, Writable } from "node:stream";
import { serve } from "./stdio.mjs";

test("framing, session ownership and EOF cleanup", async () => {
  const id = "12345678-1234-1234-1234-123456789abc";
  const closed = [];
  const replies = [];
  const output = new Writable({
    write(chunk, encoding, callback) {
      replies.push(JSON.parse(chunk.toString()));
      callback();
    },
  });
  const frame = (requestId, operation, params) =>
    JSON.stringify({ requestId, request: { operation, params } }) + "\n";
  const data =
    frame("1", "create", {}) +
    frame("2", "snapshot", { id }) +
    frame("3", "snapshot", { id: "other" });
  await serve(
    {
      create: () => id,
      snapshot: () => "hello",
      close: async (value) => closed.push(value),
    },
    Readable.from([data.slice(0, 17), data.slice(17)]),
    output,
  );
  assert.equal(replies[0].result, id);
  assert.equal(replies[1].result, "hello");
  assert.equal(replies[2].ok, false);
  assert.deepEqual(closed, [id]);
});
test("reject oversized frame", async () => {
  await assert.rejects(
    serve(
      {},
      Readable.from([Buffer.alloc(524289)]),
      new Writable({
        write(c, e, cb) {
          cb();
        },
      }),
    ),
    /Frame too large/,
  );
});
