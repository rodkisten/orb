import { assertRecoverySafe } from './recovery-guard.mjs';

export async function orchestrateRecovery({
  withAdministrativeLock,
  withLifecycleLock,
  verifyEnvironment,
  collectEvidence,
  recover,
}) {
  return withAdministrativeLock(() =>
    withLifecycleLock(async () => {
      await verifyEnvironment();

      const evidence = await collectEvidence();
      assertRecoverySafe(evidence);

      // Revalidate the environment before the transactional mutation.
      await verifyEnvironment();

      const recovered = await recover();

      if (!Number.isSafeInteger(recovered) || recovered < 0)
        throw new Error('Invalid recovery result');

      return {
        recovered,
        admission: 'draining',
        restarted: false,
      };
    }),
  );
}
