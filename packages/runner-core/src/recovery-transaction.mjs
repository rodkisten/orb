// Requires exclusive lifecycle ownership and verified executor quiescence.
export function recoverInterruptedJobs(db) {
  db.exec("BEGIN IMMEDIATE");

  try {
    const admission = db
      .prepare("SELECT draining FROM runner_admission WHERE id=1")
      .get();

    if (admission?.draining !== 1)
      throw new Error("Recovery requires blocked admission");

    const result = db
      .prepare(
        "UPDATE jobs SET state='failed',finished_at=?,result=? WHERE state='running'",
      )
      .run(
        Date.now(),
        JSON.stringify({
          status: "failed",
          reason: "worker_interrupted",
        }),
      );

    db.exec("COMMIT");
    return result.changes;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
