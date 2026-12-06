import { DatabaseSync } from "node:sqlite";
const [action, ...extra] = process.argv.slice(2);
if (extra.length || !["drain", "resume", "status"].includes(action))
  throw new Error("Expected drain, resume or status");
const db = new DatabaseSync("/var/lib/orb-runner/jobs.sqlite", { open: true });
try {
  db.exec("PRAGMA busy_timeout=5000");
  if (action !== "status") {
    const result = db
      .prepare("UPDATE runner_admission SET draining=? WHERE id=1")
      .run(action === "drain" ? 1 : 0);
    if (result.changes !== 1) throw new Error("Admission gate unavailable");
  }
  const status = db
    .prepare(
      "SELECT draining, (SELECT count(*) FROM jobs WHERE state='queued') AS queued, (SELECT count(*) FROM jobs WHERE state='running') AS running FROM runner_admission WHERE id=1",
    )
    .get();
  if (!status) throw new Error("Admission gate unavailable");
  console.log(JSON.stringify(status));
} finally {
  db.close();
}
