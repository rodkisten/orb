import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openDomMemory } from "./dom-memory.mjs";

import {
  openSessionMemory,
  normalizeStructure,
  compareStructures,
} from "./session-memory.mjs";

const button = [{ role: "button" }];
const link = [{ role: "link" }];

function fixture(t, options) {
  const memory = openSessionMemory(":memory:", options);

  t.after(() => memory.close());

  return memory;
}

test("drops private scalar values", () => {
  assert.deepEqual(
    normalizeStructure([
      {
        role: "textbox",
        value: "private",
        name: "private",
        selector: "private",
        token: "private",
      },
    ]),
    [
      {
        role: "textbox",
        disabled: false,
      },
    ],
  );
});

test("deduplicates consecutive versions", (t) => {
  const memory = fixture(t);

  const first = memory.observe("a", button);
  const second = memory.observe("a", button);

  assert.equal(first.version, second.version);
  assert.equal(second.changed, false);
  assert.equal(second.observations, 2);
});

test("preserves A-B-A transitions", (t) => {
  const memory = fixture(t);

  const first = memory.observe("a", button);
  memory.observe("a", link);
  const last = memory.observe("a", button);

  assert.notEqual(first.version, last.version);
  assert.equal(first.fingerprint, last.fingerprint);
});

test("isolates session histories", (t) => {
  const memory = fixture(t);

  memory.observe("a", button);
  const other = memory.observe("b", link);

  assert.equal(memory.history("a").length, 1);
  assert.equal(memory.get("a", other.version), null);
});

test("retention is bounded per session", (t) => {
  const memory = fixture(t, {
    maxVersions: 2,
  });

  memory.observe("a", button);
  memory.observe("a", link);
  memory.observe("a", button);

  assert.equal(memory.history("a").length, 2);
});

test("global retention is bounded", (t) => {
  const memory = fixture(t, {
    maxVersions: 2,
    maxSnapshots: 2,
  });

  memory.observe("a", button);
  memory.observe("b", button);
  memory.observe("c", button);

  assert.equal(memory.history("a").length, 0);
});

test("diff detects structural changes", () => {
  assert.equal(compareStructures(button, link)[0].type, "changed");

  assert.equal(compareStructures([], button)[0].type, "added");

  assert.equal(compareStructures(button, [])[0].type, "removed");
});

test("compares persisted versions", (t) => {
  const memory = fixture(t);

  const first = memory.observe("a", button);
  const last = memory.observe("a", link);

  assert.equal(memory.diff("a", first.version, last.version).changes.length, 1);
});

test("rejects unknown versions", (t) => {
  const memory = fixture(t);

  assert.throws(() => memory.diff("a", 1, 2), /unavailable/);
});

test("reuses existing DOM SQLite database", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "prisma-memory-"));

  t.after(() =>
    rm(directory, {
      recursive: true,
      force: true,
    }),
  );

  const path = join(directory, "dom-memory.sqlite");

  const dom = openDomMemory(path);
  const memory = openSessionMemory(path);

  try {
    memory.observe("a", button);

    assert.equal(dom.summary().state, "ready");
  } finally {
    memory.close();
    dom.close();
  }

  const reopened = openSessionMemory(path);

  try {
    assert.equal(reopened.history("a").length, 1);
  } finally {
    reopened.close();
  }
});
