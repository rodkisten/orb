import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import { dirname } from "node:path";
import {
  normalizeContract,
  contractFingerprint,
} from "./contract-registry.mjs";
import { createContractHistory } from "./contract-history.mjs";

export function openContractStore(
  path,
  {
    maxOperations = 256,
    maxVersions = 8,
    maxTransitions = 32,
    now = Date.now,
  } = {},
) {
  if (
    !Number.isInteger(maxOperations) ||
    maxOperations < 1 ||
    maxOperations > 4096 ||
    !Number.isInteger(maxVersions) ||
    maxVersions < 1 ||
    maxVersions > 64 ||
    !Number.isInteger(maxTransitions) ||
    maxTransitions < 1 ||
    maxTransitions > 128
  )
    throw new RangeError("Invalid store limits");

  if (path !== ":memory:") {
    mkdirSync(dirname(path), {
      recursive: true,
      mode: 0o700,
    });
  }

  const db = new DatabaseSync(path);

  let history;
  try {
    if (path !== ":memory:") chmodSync(path, 0o600);

    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = DELETE;
      PRAGMA synchronous = FULL;

      CREATE TABLE IF NOT EXISTS contracts (
        operation_key TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        contract_json TEXT NOT NULL,
        observations INTEGER NOT NULL DEFAULT 1,
        first_seen INTEGER NOT NULL,
        last_seen INTEGER NOT NULL,
        PRIMARY KEY (operation_key, fingerprint)
      );

      CREATE INDEX IF NOT EXISTS contracts_seen
      ON contracts(last_seen);
    `);
    history = createContractHistory(db, maxTransitions);
  } catch (error) {
    db.close();
    throw error;
  }

  const upsert = db.prepare(`
    INSERT INTO contracts (
      operation_key, fingerprint, contract_json,
      first_seen, last_seen
    ) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(operation_key, fingerprint)
    DO UPDATE SET
      observations = observations + 1,
      last_seen = excluded.last_seen
  `);

  const pruneVersions = db.prepare(`
    DELETE FROM contracts
    WHERE operation_key = ?
    AND fingerprint NOT IN (
      SELECT fingerprint FROM contracts
      WHERE operation_key = ?
      ORDER BY (fingerprint = ?) DESC, last_seen DESC, fingerprint
      LIMIT ?
    )
  `);

  const pruneOperations = db.prepare(`
    DELETE FROM contracts
    WHERE operation_key NOT IN (
      SELECT operation_key FROM contracts
      GROUP BY operation_key
      ORDER BY (operation_key = ?) DESC, MAX(last_seen) DESC, operation_key
      LIMIT ?
    )
  `);

  const select = db.prepare(`
    SELECT * FROM contracts
    ORDER BY operation_key, last_seen DESC, fingerprint
  `);

  return {
    observe(input) {
      const contract = normalizeContract(input);
      if (!contract) return null;

      const fingerprint = contractFingerprint(contract);
      const key = `${contract.method}:${contract.operation}`;
      const timestamp = now();

      db.exec("BEGIN IMMEDIATE");
      try {
        history.record(key, fingerprint, contract, timestamp);
        upsert.run(
          key,
          fingerprint,
          JSON.stringify(contract),
          timestamp,
          timestamp,
        );
        pruneVersions.run(key, key, fingerprint, maxVersions);
        pruneOperations.run(key, maxOperations);
        history.pruneOrphans();
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }

      return fingerprint;
    },

    snapshot() {
      return select.all().map((row) => {
        const contract = normalizeContract(JSON.parse(row.contract_json));

        if (!contract || contractFingerprint(contract) !== row.fingerprint)
          throw new Error("Invalid stored contract");

        return {
          key: row.operation_key,
          fingerprint: row.fingerprint,
          contract,
          observations: row.observations,
          firstSeen: row.first_seen,
          lastSeen: row.last_seen,
        };
      });
    },

    history: (input) => history.page(input),
    diff: (input) => history.diff(input),
    historySummary: () => history.summary(),

    close() {
      db.close();
    },
  };
}
