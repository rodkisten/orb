import {
  compareContracts,
  contractKey,
  validFingerprint,
} from "./contract-drift.mjs";
import {
  contractFingerprint,
  normalizeContract,
} from "./contract-registry.mjs";

export const HISTORY_PAGE_SIZE = 10;

function readContract(row) {
  if (!row) return null;
  const contract = normalizeContract(JSON.parse(row.contract_json));
  if (
    !contract ||
    contractFingerprint(contract) !== row.fingerprint ||
    contractKey(contract) !== row.operation_key
  )
    throw new Error("Invalid stored contract");
  return contract;
}

export function createContractHistory(db, maxTransitions) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS contract_transitions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      operation_key TEXT NOT NULL,
      from_fingerprint TEXT,
      to_fingerprint TEXT NOT NULL,
      observed_at INTEGER NOT NULL,
      revisited INTEGER NOT NULL,
      changes_json TEXT
    );
    CREATE INDEX IF NOT EXISTS contract_transitions_key
    ON contract_transitions(operation_key, id DESC);
  `);

  const latest = db.prepare(`
    SELECT to_fingerprint FROM contract_transitions
    WHERE operation_key = ? ORDER BY id DESC LIMIT 1
  `);
  const version = db.prepare(`
    SELECT * FROM contracts WHERE operation_key = ? AND fingerprint = ?
  `);
  const insert = db.prepare(`
    INSERT INTO contract_transitions
    (operation_key, from_fingerprint, to_fingerprint, observed_at, revisited, changes_json)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const prune = db.prepare(`
    DELETE FROM contract_transitions WHERE operation_key = ? AND id NOT IN (
      SELECT id FROM contract_transitions WHERE operation_key = ? ORDER BY id DESC LIMIT ?
    )
  `);
  const pruneOrphans = db.prepare(`
    DELETE FROM contract_transitions WHERE operation_key NOT IN (
      SELECT DISTINCT operation_key FROM contracts
    )
  `);
  const counts = db.prepare(`
    SELECT COUNT(*) AS transitions,
      COALESCE(SUM(from_fingerprint IS NOT NULL AND
        json_extract(changes_json, '$.classification') != 'schema-availability'), 0) AS changes
    FROM contract_transitions
  `);
  const count = db.prepare(
    "SELECT COUNT(*) AS total FROM contract_transitions WHERE operation_key = ?",
  );
  const list = db.prepare(`
    SELECT * FROM contract_transitions WHERE operation_key = ?
    ORDER BY id DESC LIMIT ? OFFSET ?
  `);

  return {
    record(key, fingerprint, contract, now) {
      const previous = latest.get(key)?.to_fingerprint ?? null;
      if (previous === fingerprint) return;
      const before = previous ? readContract(version.get(key, previous)) : null;
      if (previous && !before) throw new Error("Missing current contract");
      const changes = before ? compareContracts(before, contract) : null;
      const revisited = Boolean(previous && version.get(key, fingerprint));
      insert.run(
        key,
        previous,
        fingerprint,
        now,
        Number(revisited),
        changes ? JSON.stringify(changes) : null,
      );
      prune.run(key, key, maxTransitions);
    },

    pruneOrphans() {
      pruneOrphans.run();
    },

    summary() {
      return counts.get();
    },

    page(input) {
      const key = contractKey(input);
      const index = input.index ?? 0;
      if (!Number.isSafeInteger(index) || index < 0 || index > 9999)
        throw new RangeError("Invalid history page");
      return {
        key,
        page: index,
        pageSize: HISTORY_PAGE_SIZE,
        total: count.get(key).total,
        entries: list
          .all(key, HISTORY_PAGE_SIZE, index * HISTORY_PAGE_SIZE)
          .map((row) => ({
            id: row.id,
            from: row.from_fingerprint,
            to: row.to_fingerprint,
            observedAt: row.observed_at,
            revisited: Boolean(row.revisited),
            changes: row.changes_json ? JSON.parse(row.changes_json) : null,
          })),
      };
    },

    diff(input) {
      const key = contractKey(input);
      if (!validFingerprint(input.from) || !validFingerprint(input.to))
        throw new RangeError("Invalid contract fingerprint");
      const before = readContract(version.get(key, input.from));
      const after = readContract(version.get(key, input.to));
      return {
        key,
        from: input.from,
        to: input.to,
        state: before && after ? "ready" : "not-retained",
        changes: before && after ? compareContracts(before, after) : null,
      };
    },
  };
}
