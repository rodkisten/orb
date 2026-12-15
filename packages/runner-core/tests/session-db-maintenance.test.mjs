import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { maintainSessionDatabase } from "../src/session-db-maintenance.mjs";

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "orb-session-maintenance-"));

  const path = join(directory, "sessions.sqlite");

  const db = new DatabaseSync(path);

  db.exec(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE checkpoints (
      id INTEGER PRIMARY KEY,
      payload BLOB
    );

    INSERT INTO checkpoints(payload)
    VALUES (zeroblob(4096));
  `);

  t.after(() => {
    db.close();

    rmSync(directory, {
      recursive: true,
      force: true,
    });
  });

  return { db, path };
}

test("reports physical SQLite database size", (t) => {
  const f = fixture(t);

  const result = maintainSessionDatabase(f.path);

  assert.equal(result.status, "completed");
  assert.ok(result.databaseBytes > 0);
  assert.equal(result.compacted, false);
});

test("maintenance preserves stored checkpoints", (t) => {
  const f = fixture(t);

  maintainSessionDatabase(f.path);

  const result = f.db
    .prepare("SELECT length(payload) AS bytes FROM checkpoints")
    .get();

  assert.equal(result.bytes, 4096);
});

test("rejects relative database paths", () => {
  assert.throws(
    () => maintainSessionDatabase("sessions.sqlite"),
    /Absolute database path required/,
  );
});

test("small databases are not unnecessarily compacted", (t) => {
  const f = fixture(t);

  const result = maintainSessionDatabase(f.path, { compact: true });

  assert.equal(result.compacted, false);
});
