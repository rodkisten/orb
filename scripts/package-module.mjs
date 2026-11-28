import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
const sha = process.env.MODULE_SHA;
if (!sha || !/^[a-f0-9]{40}$/.test(sha)) throw new Error("Invalid module SHA");
const origin = process.env.MODULE_ORIGIN || "https://orb.migos.club";
const root = new URL("../apps/web/", import.meta.url);
const source = new URL("dist-module/", root);
const target = new URL(`dist/modules/orb/${sha}/`, root);
const manifest = JSON.parse(
  await readFile(new URL("mf-manifest.json", source), "utf8"),
);
if (!manifest || typeof manifest !== "object" || Array.isArray(manifest))
  throw new Error("Invalid federation manifest");
await mkdir(target, { recursive: true });
await cp(source, target, { recursive: true });
await writeFile(
  new URL("dist/rod-module.json", root),
  JSON.stringify(
    {
      name: "rod_orb",
      sha,
      manifest: `${origin}/modules/orb/${sha}/mf-manifest.json`,
      exposes: ["./Previews"],
    },
    null,
    2,
  ) + "\n",
);
