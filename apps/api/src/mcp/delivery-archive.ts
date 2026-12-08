import {
  MAX_PROVENANCE_ARCHIVE_BYTES,
  MAX_PROVENANCE_JSON_BYTES,
} from "./delivery-provenance";

export async function readBoundedStream(
  stream: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<Uint8Array> {
  if (!stream) throw new Error("ARCHIVE_BODY_MISSING");

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      size += value.byteLength;

      if (size > limit) {
        throw new Error("ARCHIVE_LIMIT_EXCEEDED");
      }

      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }

  const result = new Uint8Array(size);
  let offset = 0;

  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return result;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;

  for (const byte of bytes) {
    crc ^= byte;

    for (let i = 0; i < 8; i++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }

  return (crc ^ 0xffffffff) >>> 0;
}

export async function extractProvenanceZip(
  bytes: Uint8Array,
): Promise<Uint8Array> {
  if (bytes.length < 22 || bytes.length > MAX_PROVENANCE_ARCHIVE_BYTES) {
    throw new Error("ZIP_SIZE_REJECTED");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const u16 = (offset: number) => view.getUint16(offset, true);

  const u32 = (offset: number) => view.getUint32(offset, true);

  const require = (condition: boolean) => {
    if (!condition) throw new Error("ZIP_INVALID");
  };

  let end = -1;

  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (u32(i) === 0x06054b50 && i + 22 + u16(i + 20) === bytes.length) {
      end = i;
      break;
    }
  }

  require(end >= 0);

  require(
    u16(end + 4) === 0 &&
      u16(end + 6) === 0 &&
      u16(end + 8) === 1 &&
      u16(end + 10) === 1,
  );

  const directorySize = u32(end + 12);
  const directory = u32(end + 16);

  require(
    directorySize >= 46 &&
      directory + directorySize === end &&
      u32(directory) === 0x02014b50,
  );

  const flags = u16(directory + 8);
  const method = u16(directory + 10);
  const checksum = u32(directory + 16);
  const compressedSize = u32(directory + 20);
  const expandedSize = u32(directory + 24);
  const nameSize = u16(directory + 28);
  const extraSize = u16(directory + 30);
  const commentSize = u16(directory + 32);
  const local = u32(directory + 42);

  require(
    (flags & ~0x0808) === 0 &&
      (method === 0 || method === 8) &&
      expandedSize > 0 &&
      expandedSize <= MAX_PROVENANCE_JSON_BYTES &&
      compressedSize > 0 &&
      compressedSize <= MAX_PROVENANCE_ARCHIVE_BYTES &&
      u16(directory + 34) === 0 &&
      local === 0 &&
      46 + nameSize + extraSize + commentSize === directorySize,
  );

  const expectedName = new TextEncoder().encode("deployment-provenance.json");

  function matchesName(offset: number, length: number) {
    return (
      length === expectedName.length &&
      expectedName.every((byte, index) => bytes[offset + index] === byte)
    );
  }

  require(matchesName(directory + 46, nameSize));

  require(
    directory >= 30 &&
      u32(local) === 0x04034b50 &&
      u16(local + 6) === flags &&
      u16(local + 8) === method,
  );

  const localNameSize = u16(local + 26);
  const localExtraSize = u16(local + 28);

  require(matchesName(local + 30, localNameSize));

  const start = local + 30 + localNameSize + localExtraSize;
  const finish = start + compressedSize;

  require(finish <= directory);

  if (flags & 8) {
    const descriptorSize = directory - finish;

    require(descriptorSize === 12 || descriptorSize === 16);

    let descriptor = finish;

    if (descriptorSize === 16) {
      require(u32(descriptor) === 0x08074b50);
      descriptor += 4;
    }

    require(
      u32(descriptor) === checksum &&
        u32(descriptor + 4) === compressedSize &&
        u32(descriptor + 8) === expandedSize,
    );
  } else {
    require(
      finish === directory &&
        u32(local + 14) === checksum &&
        u32(local + 18) === compressedSize &&
        u32(local + 22) === expandedSize,
    );
  }

  const compressed = bytes.slice(start, finish);

  const expanded =
    method === 0
      ? compressed
      : await readBoundedStream(
          new Blob([new Uint8Array(compressed).buffer])
            .stream()
            .pipeThrough(new DecompressionStream("deflate-raw")),
          MAX_PROVENANCE_JSON_BYTES,
        );

  require(expanded.length === expandedSize && crc32(expanded) === checksum);

  return expanded;
}
