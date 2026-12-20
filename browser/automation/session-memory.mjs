import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync, chmodSync } from "node:fs";
import { dirname } from "node:path";

const ROLES = new Set([
  "button",
  "link",
  "textbox",
  "checkbox",
  "radio",
  "combobox",
  "listbox",
  "option",
  "slider",
  "heading",
  "switch",
  "other",
]);

export function normalizeStructure(elements) {
  if (!Array.isArray(elements)) {
    throw new Error("Invalid snapshot structure");
  }

  return elements.slice(0, 256).map((element) => ({
    role: ROLES.has(element.role) ? element.role : "other",
    disabled: element.disabled === true,
  }));
}

export function structureFingerprint(elements) {
  return createHash("sha256")
    .update(JSON.stringify(normalizeStructure(elements)))
    .digest("hex");
}

export function compareStructures(before, after) {
  const previous = normalizeStructure(before);
  const current = normalizeStructure(after);
  const changes = [];

  for (
    let index = 0;
    index < Math.max(previous.length, current.length);
    index++
  ) {
    const from = previous[index] ?? null;
    const to = current[index] ?? null;

    if (JSON.stringify(from) !== JSON.stringify(to)) {
      changes.push({
        index,
        type: !from ? "added" : !to ? "removed" : "changed",
        from,
        to,
      });
    }
  }

  return changes;
}

function initialize(path) {
  if (path !== ":memory:") {
    mkdirSync(dirname(path), {
      recursive: true,
      mode: 0o700,
    });
  }

  const db = new DatabaseSync(path);

  try {
    if (path !== ":memory:") {
      chmodSync(path, 0o600);
    }

    db.exec(`
      PRAGMA busy_timeout = 3000;
      PRAGMA synchronous = FULL;

      CREATE TABLE IF NOT EXISTS session_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        structure_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_seen INTEGER NOT NULL,
        observations INTEGER NOT NULL DEFAULT 1
      );

      CREATE INDEX IF NOT EXISTS session_snapshot_idx
      ON session_snapshots(session_id, id DESC);
    `);

    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function decode(row) {
  if (!row) return null;

  const elements = normalizeStructure(JSON.parse(row.structure_json));

  if (structureFingerprint(elements) !== row.fingerprint) {
    throw new Error("Invalid snapshot fingerprint");
  }

  return {
    version: row.id,
    sessionId: row.session_id,
    fingerprint: row.fingerprint,
    elements,
    createdAt: row.created_at,
    lastSeen: row.last_seen,
    observations: row.observations,
  };
}

function writeSnapshot(db, sessionId, input, options) {
  const elements = normalizeStructure(input);
  const fingerprint = structureFingerprint(elements);
  const timestamp = options.now();

  const previous = db
    .prepare(`
    SELECT *
    FROM session_snapshots
    WHERE session_id = ?
    ORDER BY id DESC
    LIMIT 1
  `)
    .get(sessionId);

  if (previous?.fingerprint === fingerprint) {
    db.prepare(`
      UPDATE session_snapshots
      SET last_seen = ?,
          observations = MIN(observations + 1, 2147483647)
      WHERE id = ?
    `).run(timestamp, previous.id);

    return {
      ...decode(previous),
      lastSeen: timestamp,
      observations: Math.min(previous.observations + 1, 2147483647),
      changed: false,
    };
  }

  const result = db
    .prepare(`
    INSERT INTO session_snapshots (
      session_id,
      fingerprint,
      structure_json,
      created_at,
      last_seen
    )
    VALUES (?, ?, ?, ?, ?)
  `)
    .run(
      sessionId,
      fingerprint,
      JSON.stringify(elements),
      timestamp,
      timestamp,
    );

  db.prepare(`
    DELETE FROM session_snapshots
    WHERE session_id = ?
      AND id NOT IN (
        SELECT id
        FROM session_snapshots
        WHERE session_id = ?
        ORDER BY id DESC
        LIMIT ?
      )
  `).run(sessionId, sessionId, options.maxVersions);

  db.prepare(`
    DELETE FROM session_snapshots
    WHERE id NOT IN (
      SELECT id
      FROM session_snapshots
      ORDER BY id DESC
      LIMIT ?
    )
  `).run(options.maxSnapshots);

  return {
    version: Number(result.lastInsertRowid),
    sessionId,
    fingerprint,
    elements,
    createdAt: timestamp,
    lastSeen: timestamp,
    observations: 1,
    changed: true,
  };
}

export function openSessionMemory(
  path,
  { maxVersions = 32, maxSnapshots = 2048, now = Date.now } = {},
) {
  if (
    !Number.isSafeInteger(maxVersions) ||
    maxVersions < 2 ||
    maxVersions > 256 ||
    !Number.isSafeInteger(maxSnapshots) ||
    maxSnapshots < maxVersions ||
    maxSnapshots > 16384
  ) {
    throw new Error("Invalid memory retention");
  }

  const db = initialize(path);
  let closed = false;

  function get(sessionId, version) {
    return decode(
      db
        .prepare(`
        SELECT *
        FROM session_snapshots
        WHERE session_id = ? AND id = ?
      `)
        .get(sessionId, version),
    );
  }

  return {
    observe(sessionId, elements) {
      db.exec("BEGIN IMMEDIATE");

      try {
        const result = writeSnapshot(db, sessionId, elements, {
          maxVersions,
          maxSnapshots,
          now,
        });

        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },

    get,

    history(sessionId, index = 0) {
      if (!Number.isSafeInteger(index) || index < 0 || index > 9999) {
        throw new Error("Invalid history page");
      }

      return db
        .prepare(`
        SELECT *
        FROM session_snapshots
        WHERE session_id = ?
        ORDER BY id DESC
        LIMIT 10 OFFSET ?
      `)
        .all(sessionId, index * 10)
        .map(decode);
    },

    diff(sessionId, from, to) {
      const previous = get(sessionId, from);
      const current = get(sessionId, to);

      if (!previous || !current) {
        throw new Error("Snapshot unavailable");
      }

      return {
        from,
        to,
        changes: compareStructures(previous.elements, current.elements),
      };
    },

    health() {
      return {
        version: 1,
        state: closed ? "closed" : "ready",
      };
    },

    close() {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}
