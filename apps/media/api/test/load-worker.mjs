import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const ts = createRequire(import.meta.url)("typescript");
const cache = new Map();
function compile(url) {
  if (cache.has(url.href)) return cache.get(url.href);
  const source = readFileSync(url, "utf8");
  const js = ts
    .transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
      },
    })
    .outputText.replace(
      /(from\s+['"])(\.\.?\/[^'"]+)(['"])/g,
      (_, prefix, path, suffix) => {
        const target = new URL(path.endsWith(".ts") ? path : path + ".ts", url);
        return prefix + compile(target) + suffix;
      },
    );
  const result =
    "data:text/javascript;base64," + Buffer.from(js).toString("base64");
  cache.set(url.href, result);
  return result;
}
export async function loadWorker(url) {
  return (await import(compile(url))).default;
}

export async function loadModule(url) {
  return import(compile(url));
}
