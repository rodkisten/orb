import { DatabaseSync } from "node:sqlite";
import { isAbsolute } from "node:path";

export function maintainSessionDatabase(path, { compact = false } = {}) {
  if (typeof path !== "string" || !isAbsolute(path))
    throw new Error("Absolute database path required");

  const db = new DatabaseSync(path, {
    open: true,
  });

  try {
    db.exec("PRAGMA busy_timeout = 5000");

    const checkpoint = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();

    if (checkpoint.busy)
      return {
        status: "busy",
        compacted: false,
      };

    const pageSize = Number(db.prepare("PRAGMA page_size").get().page_size);

    const pages = Number(db.prepare("PRAGMA page_count").get().page_count);

    const freePages = Number(
      db.prepare("PRAGMA freelist_count").get().freelist_count,
    );

    let compacted = false;

    if (
      compact &&
      freePages * pageSize >= 32 * 1024 * 1024 &&
      freePages / Math.max(1, pages) >= 0.25
    ) {
      db.exec("VACUUM");

      db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();

      compacted = true;
    }

    const remainingPages = Number(
      db.prepare("PRAGMA page_count").get().page_count,
    );

    return {
      status: "completed",
      compacted,
      pageSize,
      pages: remainingPages,
      databaseBytes: remainingPages * pageSize,
      freePagesBefore: freePages,
    };
  } finally {
    db.close();
  }
}
