/**
 * Execute a transformation against a checkpoint. The adapter owns storage,
 * validation and restoration; no Git worktree or publication is required.
 */
export async function runRepairTransaction({
  checkpoint,
  restore,
  fingerprint,
  validate,
  transform,
}) {
  const saved = await checkpoint();
  const before = await fingerprint();

  let proposal;
  let validation;

  try {
    proposal = await transform();

    if (!["changed", "unchanged"].includes(proposal?.status))
      throw new Error("Transformation did not complete successfully");

    const after = await fingerprint();

    if (after === before) return { status: "unchanged", proposal };

    validation = await validate();

    if (validation?.accepted === true)
      return { status: "accepted", proposal, validation, before, after };
  } catch (error) {
    validation = { accepted: false, error: String(error) };
  }
  // Restoration failures must propagate; never continue with uncertain state.
  await restore(saved);

  if ((await fingerprint()) !== before)
    throw new Error("Repair rollback verification failed");

  return { status: "rolled_back", proposal, validation, before };
}
