import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import { dirname } from "node:path";

import { normalizeDomContract } from "./dom-contract.mjs";

import { domFingerprint, compareDomContracts } from "./dom-fingerprint.mjs";

import { classifyEvidence } from "./confidence-engine.mjs";

const VERSION = 1;
const PAGE_SIZE = 10;

export function openDomMemory(
  path,
  { maxSnapshots = 256, now = Date.now } = {},
) {
  if (
    !Number.isInteger(maxSnapshots) ||
    maxSnapshots < 2 ||
    maxSnapshots > 4096
  ) {
    throw new RangeError("Invalid retention limit");
  }

  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  }

  const db = new DatabaseSync(path);

  try {
    if (path !== ":memory:") chmodSync(path, 0o600);

    db.exec(`
      PRAGMA busy_timeout = 3000;
      PRAGMA journal_mode = DELETE;
      PRAGMA synchronous = FULL;

      CREATE TABLE IF NOT EXISTS dom_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        fingerprint TEXT NOT NULL,
        contract_json TEXT NOT NULL,
        classification TEXT NOT NULL,
        first_seen INTEGER NOT NULL,
        last_seen INTEGER NOT NULL,
        observations INTEGER NOT NULL DEFAULT 1
      );

      CREATE INDEX IF NOT EXISTS dom_fingerprint_idx
      ON dom_snapshots(fingerprint);

      CREATE TABLE IF NOT EXISTS dom_metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      INSERT OR IGNORE INTO dom_metadata
      VALUES ('schema_version', '1');
    `);

    const schema = db
      .prepare(`
      SELECT value
      FROM dom_metadata
      WHERE key = 'schema_version'
    `)
      .get();

    if (schema?.value !== String(VERSION)) {
      throw new Error("Unsupported DOM memory version");
    }
  } catch (error) {
    db.close();
    throw error;
  }

  let closed = false;

  const latest = db.prepare(`
    SELECT *
    FROM dom_snapshots
    ORDER BY id DESC
    LIMIT 1
  `);

  const insert = db.prepare(`
    INSERT INTO dom_snapshots (
      fingerprint,
      contract_json,
      classification,
      first_seen,
      last_seen,
      observations
    )
    VALUES (?, ?, ?, ?, ?, 1)
  `);

  const touch = db.prepare(`
    UPDATE dom_snapshots
    SET
      last_seen = ?,
      contract_json = ?,
      observations = MIN(
        observations + 1,
        2147483647
      )
    WHERE id = ?
  `);

  const prune = db.prepare(`
    DELETE FROM dom_snapshots
    WHERE id NOT IN (
      SELECT id
      FROM dom_snapshots
      ORDER BY id DESC
      LIMIT ?
    )
  `);

  function decode(row) {
    if (!row) return null;

    const contract = normalizeDomContract(JSON.parse(row.contract_json).counts);

    if (domFingerprint(contract) !== row.fingerprint) {
      throw new Error("Invalid stored fingerprint");
    }

    return {
      id: row.id,
      fingerprint: row.fingerprint,
      contract,
      classification: classifyEvidence(contract).classification,
      firstSeen: row.first_seen,
      lastSeen: row.last_seen,
      observations: row.observations,
    };
  }

  function write(input) {
    const contract = normalizeDomContract(input?.counts);

    const values = Object.values(contract.counts);

    // Never store completely unavailable inspections.
    if (!values.some((value) => value !== null)) {
      return null;
    }

    const fingerprint = domFingerprint(contract);
    const classification = classifyEvidence(contract).classification;

    const previous = latest.get();
    const timestamp = now();
    const serialized = JSON.stringify(contract);

    if (previous?.fingerprint === fingerprint) {
      touch.run(timestamp, serialized, previous.id);

      return {
        id: previous.id,
        fingerprint,
        changed: false,
      };
    }

    const result = insert.run(
      fingerprint,
      serialized,
      classification,
      timestamp,
      timestamp,
    );

    const drift = previous
      ? compareDomContracts(decode(previous).contract, contract)
      : null;

    return {
      id: Number(result.lastInsertRowid),
      fingerprint,
      changed: Boolean(previous),
      drift,
    };
  }

  function observeBatch(inputs) {
    if (!Array.isArray(inputs) || inputs.length > 128) {
      throw new RangeError("Invalid DOM batch");
    }

    db.exec("BEGIN IMMEDIATE");

    try {
      const results = inputs.map(write);

      prune.run(maxSnapshots);

      db.exec("COMMIT");

      return results;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  return {
    observe(input) {
      return observeBatch([input])[0];
    },

    observeBatch,

    summary() {
      const stats = db
        .prepare(`
        SELECT
          COUNT(*) AS snapshots,
          COUNT(DISTINCT fingerprint) AS fingerprints,
          COALESCE(SUM(observations), 0) AS observations
        FROM dom_snapshots
      `)
        .get();

      const current = decode(latest.get());

      return {
        version: VERSION,
        state: "ready",
        ...stats,
        pageSize: PAGE_SIZE,
        pages: Math.ceil(stats.snapshots / PAGE_SIZE),
        latest: current
          ? {
              id: current.id,
              fingerprint: current.fingerprint,
              classification: current.classification,
              lastSeen: current.lastSeen,
            }
          : null,
      };
    },

    page(index = 0) {
      if (!Number.isInteger(index) || index < 0 || index > 9999) {
        throw new RangeError("Invalid page");
      }

      const total = db
        .prepare(`
        SELECT COUNT(*) AS total
        FROM dom_snapshots
      `)
        .get().total;

      const entries = db
        .prepare(`
        SELECT *
        FROM dom_snapshots
        ORDER BY id DESC
        LIMIT ? OFFSET ?
      `)
        .all(PAGE_SIZE, index * PAGE_SIZE)
        .map(decode);

      return {
        version: VERSION,
        index,
        total,
        pageSize: PAGE_SIZE,
        entries,
      };
    },

    diff() {
      const rows = db
        .prepare(`
        SELECT *
        FROM dom_snapshots
        ORDER BY id DESC
        LIMIT 2
      `)
        .all();

      if (rows.length < 2) {
        return {
          version: VERSION,
          available: false,
          changes: [],
        };
      }

      const current = decode(rows[0]);
      const previous = decode(rows[1]);

      return {
        version: VERSION,
        available: true,
        from: previous.fingerprint,
        to: current.fingerprint,
        ...compareDomContracts(previous.contract, current.contract),
      };
    },

    close() {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}
