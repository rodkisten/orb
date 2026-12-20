function transformOptions(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (
    Object.keys(input).some(
      (key) => !["width", "height", "quality", "format", "fit"].includes(key),
    )
  )
    return null;
  const {
    width,
    height,
    quality = 80,
    format = "webp",
    fit = "contain",
  } = input;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    (width as number) < 1 ||
    (height as number) < 1 ||
    (width as number) > 4096 ||
    (height as number) > 4096 ||
    (width as number) * (height as number) > 16000000 ||
    !Number.isInteger(quality) ||
    (quality as number) < 30 ||
    (quality as number) > 95 ||
    !["webp", "avif", "jpeg", "png"].includes(format as string) ||
    !["contain", "cover"].includes(fit as string)
  )
    return null;
  return (
    (fit === "contain" ? "fit-in/" : "") +
    width +
    "x" +
    height +
    "/filters:quality(" +
    quality +
    "):format(" +
    format +
    ")"
  );
}
export function presetOptions(
  value: unknown,
  preset: unknown,
  seed?: unknown,
): string | null {
  const options = transformOptions(value);
  if (!options) return null;
  if (
    seed !== undefined &&
    (preset !== "ambient" ||
      typeof seed !== "number" ||
      !Number.isInteger(seed) ||
      seed < 0 ||
      seed > 7)
  )
    return null;
  if (preset === "ambient")
    return options + (seed ? ":ambient(" + seed + ")" : ":ambient()");
  if (preset === "palette") return options + ":palette()";
  if (preset === "blur") return options + ":blur(8)";
  return options;
}
