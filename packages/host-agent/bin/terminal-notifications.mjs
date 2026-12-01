#!/usr/bin/env node
// Follow the private notification journal from an interactive SSH session.
import { open, stat } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";

const file =
  process.argv[2] ??
  join(homedir(), ".local/share/orb-host-agent/notifications.ndjson");
if (!process.stdout.isTTY) throw new Error("A terminal is required");
let offset = 0;
let inode;
let pending = Buffer.alloc(0);
const clean = (value) =>
  String(value ?? "")
    .replace(/[\x00-\x1f\x7f-\x9f]/g, "")
    .slice(0, 512);
function emit(event) {
  const state = {
    started: "working",
    running: "working",
    succeeded: "done",
    failed: "error",
    canceled: "error",
  }[event.status];
  if (!state) return;
  const msg = Buffer.from(clean(event.message)).toString("base64");
  process.stdout.write(
    "\x1b]7501;state=" + state + ":app=orb:msg=" + msg + "\x07",
  );
}
try {
  const s = await stat(file);
  offset = s.size;
  inode = s.ino;
} catch (e) {
  if (e.code !== "ENOENT") throw e;
}
for (;;) {
  try {
    const handle = await open(file, "r");
    try {
      const s = await handle.stat();
      if (inode !== s.ino || s.size < offset) {
        offset = 0;
        pending = Buffer.alloc(0);
        inode = s.ino;
      }
      const buffer = Buffer.alloc(65536);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
      offset += bytesRead;
      pending = Buffer.concat([pending, buffer.subarray(0, bytesRead)]);
      let end;
      while ((end = pending.indexOf(10)) !== -1) {
        const line = pending.subarray(0, end);
        pending = pending.subarray(end + 1);
        try {
          emit(JSON.parse(line.toString("utf8")));
        } catch {}
      }
      if (pending.length > 65536) pending = Buffer.alloc(0);
    } finally {
      await handle.close();
    }
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  await sleep(500);
}
