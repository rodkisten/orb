import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { notifyTerminal } from "../src/notifier.mjs";

test("persists events and deduplicates repeated job states", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orb-notify-"));
  try {
    const event = {
      jobId: "test-job",
      project: "orb",
      recipe: "test",
      status: "started",
    };
    await notifyTerminal(dir, event, { PATH: "/nonexistent" });
    await notifyTerminal(dir, event, { PATH: "/nonexistent" });
    await notifyTerminal(
      dir,
      { ...event, status: "succeeded" },
      { PATH: "/nonexistent" },
    );
    const rows = (await readFile(join(dir, "notifications.ndjson"), "utf8"))
      .trim()
      .split("\n")
      .map(JSON.parse);
    assert.deepEqual(
      rows.map((row) => row.status),
      ["started", "succeeded"],
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
