import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { federation } from "@module-federation/vite";
import { execFileSync } from "node:child_process";

const sha =
  process.env.MODULE_SHA ||
  execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const origin = process.env.MODULE_ORIGIN || "https://orb.migos.club";
if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("Invalid module SHA");

export default defineConfig({
  base: `${origin}/modules/orb/${sha}/`,
  plugins: [
    react(),
    tailwindcss(),
    federation({
      name: "rod_orb",
      filename: "remoteEntry.js",
      manifest: true,
      exposes: { "./Previews": "./src/modules/previews.tsx" },
      shared: {
        react: {
          singleton: true,
          requiredVersion: "^19.0.0",
          strictVersion: true,
        },
        "react-dom": {
          singleton: true,
          requiredVersion: "^19.0.0",
          strictVersion: true,
        },
        "@tanstack/react-query": {
          singleton: true,
          requiredVersion: "^5.0.0",
          strictVersion: true,
        },
      },
      dts: false,
    }),
  ],
  css: { postcss: { plugins: [] } },
  build: { target: "es2022", outDir: "dist-module" },
});
