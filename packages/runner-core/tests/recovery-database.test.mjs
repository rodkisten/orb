import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, linkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { recoverExistingDatabase } from "../src/recovery-database.mjs";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "orb-recovery-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const filename = join(dir, "jobs.sqlite");
  const db = new DatabaseSync(filename);
  db.exec(`
    CREATE TABLE runner_admission (id INTEGER PRIMARY KEY, draining INTEGER);
    INSERT INTO runner_admission VALUES (1,1);
    CREATE TABLE jobs (id TEXT PRIMARY KEY, state TEXT, finished_at INTEGER, result TEXT);
    INSERT INTO jobs VALUES ('running','running',NULL,NULL), ('queued','queued',NULL,NULL);
  `);
  db.close();
  return { dir, filename };
}

test("existing database recovery preserves queued jobs and is idempotent", (t) => {
  const { filename } = fixture(t);
  assert.equal(recoverExistingDatabase(filename), 1);
  assert.equal(recoverExistingDatabase(filename), 0);
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    assert.equal(
      db.prepare("SELECT state FROM jobs WHERE id='queued'").get().state,
      "queued",
    );
    assert.equal(
      db.prepare("SELECT state FROM jobs WHERE id='running'").get().state,
      "failed",
    );
  } finally {
    db.close();
  }
});

test("database recovery rejects missing files and aliases", (t) => {
  const { dir, filename } = fixture(t);
  assert.throws(() => recoverExistingDatabase(join(dir, "missing")), /ENOENT/);
  const alias = join(dir, "alias");
  symlinkSync(filename, alias);
  assert.throws(
    () => recoverExistingDatabase(alias),
    /Unsafe recovery database/,
  );
  linkSync(filename, join(dir, "hardlink"));
  assert.throws(
    () => recoverExistingDatabase(filename),
    /Unsafe recovery database/,
  );
});

test("database recovery does not initialize missing schema", (t) => {
  const { dir } = fixture(t);
  const filename = join(dir, "empty.sqlite");
  new DatabaseSync(filename).close();
  assert.throws(() => recoverExistingDatabase(filename), /no such table/);
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    assert.equal(
      db.prepare("SELECT count(*) AS count FROM sqlite_master").get().count,
      0,
    );
  } finally {
    db.close();
  }
});
