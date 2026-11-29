import { createHash } from "node:crypto";
import {
  createPreparationPlan,
  preparationDockerfile,
  registerPreparation,
} from "./preparation.mjs";

// The trusted checkout and build adapters must run in an isolated builder,
// never inside the execution worker or with repository-controlled credentials.
export async function prepareCommit(input, options) {
  const {
    checkout,
    build,
    registry,
    allowedRepositories,
    baseImage,
    baseImages,
    signal,
  } = options;
  signal?.throwIfAborted();
  // Validate the repository and SHA before invoking any external adapter.
  createPreparationPlan(
    input,
    allowedRepositories,
    baseImage ?? baseImages?.typescript,
    Buffer.from("validation"),
  );
  const source = await checkout({
    repository: input.repository,
    sha: input.sha,
    signal,
  });
  try {
    signal?.throwIfAborted();
    if (
      source.sha !== input.sha ||
      source.repository.toLowerCase() !== input.repository.toLowerCase()
    )
      throw new Error("Checkout provenance mismatch");
    const plan = createPreparationPlan(
      { ...input, profile: source.profile },
      allowedRepositories,
      baseImages?.[source.profile ?? "typescript"] ?? baseImage,
      source.lockfile,
    );
    const result = await build({
      plan,
      context: source.context,
      dockerfile: preparationDockerfile(plan),
      signal,
    });
    signal?.throwIfAborted();
    if (
      createHash("sha256").update(source.lockfile).digest("hex") !==
      plan.lockDigest
    )
      throw new Error("Lockfile changed during preparation");
    registerPreparation(registry, plan, result);
    const image = registry.resolve(plan.repository, plan.sha);
    if (image !== result.image)
      throw new Error("Conflicting immutable image registration");
    return { ...plan, image };
  } finally {
    await source.cleanup();
  }
}
