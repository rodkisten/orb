/** Preserve SDK-generated sourcemap associations without exposing arbitrary paths. */
export interface DebugImage {
  type: string;
  code_file?: string;
  debug_id?: string;
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export function workerCodePath(value?: string): string | undefined {
  return value &&
    /^(?:(?:app|file):\/\/\/|\.\/|\/)?(?:dist\/(?:worker-release\/)?)?(?:worker|index)\.js$/.test(
      value,
    )
    ? value
    : undefined;
}

export function safeDebugImages(
  images: readonly DebugImage[] | undefined,
  safePath: (path?: string) => string | undefined,
) {
  return (images ?? []).flatMap((image) => {
    if (
      image.type !== "sourcemap" ||
      !image.debug_id ||
      !uuid.test(image.debug_id)
    )
      return [];
    const codeFile = safePath(image.code_file);
    return codeFile
      ? [
          {
            type: "sourcemap" as const,
            code_file: codeFile,
            debug_id: image.debug_id,
          },
        ]
      : [];
  });
}
