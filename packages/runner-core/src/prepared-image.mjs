export async function resolvePreparedImage({ images, prepare, ensureImage, stage, signal }, repo, sha) {
  let image;
  try {
    image = images.resolve(repo, sha);
  } catch (error) {
    if (!prepare || error.message !== "Commit image not prepared")
      throw error;
    stage("preparing_image");
    await prepare({ repository: repo, sha }, signal);
    image = images.resolve(repo, sha);
    stage("image_prepared");
  }
  signal.throwIfAborted();
  stage("ensuring_image");
  try {
    await ensureImage?.(image, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (
      !prepare ||
      !image.startsWith("sha256:") ||
      error.message !== "Prepared image unavailable" ||
      !images.invalidateLocal
    )
      throw error;
    images.invalidateLocal(repo, sha, image);
    stage("rebuilding_local_image");
    await prepare({ repository: repo, sha }, signal);
    image = images.resolve(repo, sha);
    await ensureImage?.(image, signal);
  }
  stage("image_ready");
  return image;
}
