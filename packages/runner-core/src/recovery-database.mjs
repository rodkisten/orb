import { lstatSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { recoverInterruptedJobs } from './recovery-transaction.mjs';

// Call only while holding administrative and lifecycle ownership.
export function recoverExistingDatabase(filename) {
  const stat = lstatSync(filename);
  if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid())
    throw new Error('Unsafe recovery database');

  const db = new DatabaseSync(filename);
  try {
    db.exec('PRAGMA busy_timeout=5000');
    return recoverInterruptedJobs(db);
  } finally {
    db.close();
  }
}
