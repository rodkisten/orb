export async function resolvePreparedImage(
  { images, prepare, ensureImage, stage, signal, assertCapacity = () => {} },
  repo,
  sha,
) {
  const started = performance.now();
  let cacheHit = true;
  let image;
  try {
    image = images.resolve(repo, sha);
  } catch (error) {
    if (!prepare || error.message !== 'Commit image not prepared') throw error;
    cacheHit = false;
    const preparationStarted = performance.now();
    stage('preparing_image');
    assertCapacity();
    await prepare({ repository: repo, sha }, signal);
    image = images.resolve(repo, sha);
    stage('image_prepared', {
      durationMs: Math.round(performance.now() - preparationStarted),
    });
  }
  signal.throwIfAborted();
  const ensureStarted = performance.now();
  stage('ensuring_image', { cacheHit });
  try {
    assertCapacity();
    await ensureImage?.(image, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (
      !prepare ||
      !image.startsWith('sha256:') ||
      error.message !== 'Prepared image unavailable' ||
      !images.invalidateLocal
    )
      throw error;
    cacheHit = false;
    images.invalidateLocal(repo, sha, image);
    stage('rebuilding_local_image');
    assertCapacity();
    await prepare({ repository: repo, sha }, signal);
    image = images.resolve(repo, sha);
    assertCapacity();
    await ensureImage?.(image, signal);
  }
  try {
    images.touch?.(repo, sha);
  } catch {}
  stage('image_ready', {
    cacheHit,
    ensureDurationMs: Math.round(performance.now() - ensureStarted),
    durationMs: Math.round(performance.now() - started),
  });
  return image;
}
