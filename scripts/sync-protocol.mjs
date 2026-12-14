import { mkdir, readFile, writeFile } from "node:fs/promises";

import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

const check = process.argv.includes("--check");

const source = join(root, "core/protocol");

const targets = [
  "packages/runner-core/src/protocol",
  "packages/host-agent/src/protocol",
];

const files = ["result.mjs", "result.d.mts", "http.mjs", "http.d.mts"];

let failures = 0;

for (const target of targets) {
  const directory = join(root, target);

  if (!check) {
    await mkdir(directory, { recursive: true });
  }

  for (const file of files) {
    const original = await readFile(join(source, file));
    const destination = join(directory, file);

    if (check) {
      const current = await readFile(destination).catch(() => null);

      if (!current || !original.equals(current)) {
        console.error(`DRIFT: ${target}/${file}`);
        failures++;
      }
    } else {
      await writeFile(destination, original);
      console.log(`SYNC: ${target}/${file}`);
    }
  }
}

if (failures) {
  console.error(`${failures} protocol files differ from canonical source`);

  process.exitCode = 1;
} else {
  console.log(
    check
      ? "Protocol copies match canonical source"
      : "Protocol distribution synchronized",
  );
}
