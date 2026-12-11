import { DatabaseSync } from 'node:sqlite';

// Versioned registry: v3 requires build-verified credential-free Git workspace metadata.
// Preserve legacy rows and Docker layers; rebuild on first use.
export function openPreparedImages(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS prepared_images_v3 (
      repository TEXT NOT NULL, sha TEXT NOT NULL, image TEXT NOT NULL,
      lock_digest TEXT NOT NULL, created_at INTEGER NOT NULL,
      PRIMARY KEY(repository,sha)
    );`);
  db.exec(`CREATE TABLE IF NOT EXISTS prepared_image_usage (
      image TEXT PRIMARY KEY, last_used INTEGER NOT NULL
    );`);
  return {
    list() {
      return db
        .prepare(`SELECT p.*, COALESCE(u.last_used,p.created_at) AS last_used
        FROM prepared_images_v3 p LEFT JOIN prepared_image_usage u ON p.image=u.image`)
        .all();
    },
    touch(repository, sha) {
      db.prepare(`INSERT INTO prepared_image_usage(image,last_used)
        SELECT image,? FROM prepared_images_v3 WHERE repository=? AND sha=?
        ON CONFLICT(image) DO UPDATE SET last_used=excluded.last_used`).run(
        Date.now(),
        repository.toLowerCase(),
        sha,
      );
    },
    register({ repository, sha, image, lockDigest }) {
      if (
        !/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repository) ||
        !/^[a-f0-9]{40}$/.test(sha) ||
        !/^(?:[a-z0-9][a-z0-9./:_-]*@)?sha256:[a-f0-9]{64}$/.test(image) ||
        !/^[a-f0-9]{64}$/.test(lockDigest)
      )
        throw new Error('Invalid prepared image');
      return (
        db
          .prepare(
            'INSERT INTO prepared_images_v3 VALUES(?,?,?,?,?) ON CONFLICT(repository,sha) DO NOTHING',
          )
          .run(repository.toLowerCase(), sha, image, lockDigest, Date.now()).changes === 1
      );
    },
    invalidateLocal(repository, sha, image) {
      if (!/^sha256:[a-f0-9]{64}$/.test(image)) return false;
      const removed =
        db
          .prepare('DELETE FROM prepared_images_v3 WHERE repository=? AND sha=? AND image=?')
          .run(repository.toLowerCase(), sha, image).changes === 1;
      if (removed)
        db.prepare(`DELETE FROM prepared_image_usage WHERE image=?
        AND NOT EXISTS(SELECT 1 FROM prepared_images_v3 WHERE image=?)`).run(image, image);
      return removed;
    },
    resolve(repository, sha) {
      const row = db
        .prepare('SELECT image FROM prepared_images_v3 WHERE repository=? AND sha=?')
        .get(repository.toLowerCase(), sha);
      if (!row) throw new Error('Commit image not prepared');
      return row.image;
    },
    close() {
      db.close();
    },
  };
}
