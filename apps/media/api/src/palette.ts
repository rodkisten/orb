// Decode the first scanline of the native lossless RGB palette raster.
export async function decodePalette(bytes: ArrayBuffer) {
  if (bytes.byteLength > 65536) throw Error("Palette too large");
  const view = new DataView(bytes);
  if (
    view.byteLength < 33 ||
    view.getUint32(0) !== 0x89504e47 ||
    view.getUint32(4) !== 0x0d0a1a0a
  )
    throw Error("Invalid PNG");
  const width = view.getUint32(16),
    height = view.getUint32(20);
  const type = view.getUint8(25),
    channels = type === 2 ? 3 : type === 6 ? 4 : 0;
  if (
    width !== 64 ||
    height !== 64 ||
    view.getUint8(24) !== 8 ||
    !channels ||
    view.getUint8(28) !== 0
  )
    throw Error("Unsupported palette PNG");
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  for (let pos = 8; pos + 12 <= bytes.byteLength;) {
    const size = view.getUint32(pos);
    if (size > bytes.byteLength - pos - 12) throw Error("Invalid PNG chunk");
    if (view.getUint32(pos + 4) === 0x49444154)
      chunks.push(new Uint8Array(bytes.slice(pos + 8, pos + 8 + size)));
    pos += size + 12;
  }
  const reader = new Blob(chunks)
    .stream()
    .pipeThrough(new DecompressionStream("deflate"))
    .getReader();
  const row = new Uint8Array(1 + width * channels);
  let offset = 0;
  try {
    while (offset < row.length) {
      const { done, value } = await reader.read();
      if (done) throw Error("Truncated palette");
      const count = Math.min(value.length, row.length - offset);
      row.set(value.subarray(0, count), offset);
      offset += count;
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  const filter = row[0];
  if (filter > 4) throw Error("Invalid PNG filter");
  for (let i = 1; i < row.length; i++) {
    const left = i > channels ? row[i - channels] : 0;
    row[i] =
      (row[i] +
        (filter === 1 || filter === 4
          ? left
          : filter === 3
            ? Math.floor(left / 2)
            : 0)) &
      255;
  }
  const count = row[1];
  if (count < 1 || count > 6 || row[2] || row[3])
    throw Error("Invalid palette marker");
  const colors = Array.from(
    { length: count },
    (_, i) =>
      "#" +
      Array.from(
        row.slice(1 + (i + 1) * channels, 4 + (i + 1) * channels),
        (n) => n.toString(16).padStart(2, "0"),
      ).join(""),
  );
  return { version: 1, colors, dominant: colors[0] };
}
