import { createConnection } from "node:net";

import { chmod, lstat, mkdir, unlink } from "node:fs/promises";

import { dirname } from "node:path";

async function inspect(path) {
  return lstat(path).catch((error) => {
    if (error.code === "ENOENT") {
      return null;
    }

    throw error;
  });
}

function sameFile(first, second) {
  return (
    first && second && first.dev === second.dev && first.ino === second.ino
  );
}

async function probe(path) {
  return new Promise((resolve, reject) => {
    const client = createConnection(path);

    client.setTimeout(1000, () => {
      client.destroy(new Error("Socket probe timed out"));
    });

    client.once("connect", () => {
      client.destroy();
      resolve(true);
    });

    client.once("error", (error) => {
      if (error.code === "ECONNREFUSED") {
        resolve(false);
      } else {
        reject(error);
      }
    });
  });
}

export async function prepareSocket(path) {
  const directory = dirname(path);

  await mkdir(directory, {
    recursive: true,
    mode: 0o700,
  });

  const parent = await lstat(directory);

  if (
    !parent.isDirectory() ||
    parent.uid !== process.getuid() ||
    (parent.mode & 0o077) !== 0
  ) {
    throw new Error("Socket directory is not private");
  }

  const previous = await inspect(path);

  if (!previous) {
    return;
  }

  if (!previous.isSocket() || previous.uid !== process.getuid()) {
    throw new Error("Unsafe socket path");
  }

  if (await probe(path)) {
    throw new Error("Session service already running");
  }

  if (!sameFile(previous, await inspect(path))) {
    throw new Error("Socket changed during recovery");
  }

  await unlink(path);
}

export async function secureSocket(path) {
  const identity = await lstat(path);

  if (!identity.isSocket() || identity.uid !== process.getuid()) {
    throw new Error("Unsafe listener identity");
  }

  await chmod(path, 0o600);

  return async function cleanup() {
    if (sameFile(identity, await inspect(path))) {
      await unlink(path);
    }
  };
}
