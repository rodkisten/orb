import { build } from "esbuild";
import { createRequire } from "node:module";
import { validateDsn, type ErrorCatcherOptions } from "./index.ts";

export function errorCatcher(
  options: ErrorCatcherOptions & { nonce?: string },
) {
  const { nonce, ...config } = options;
  const entry = createRequire(import.meta.url).resolve(
    "@rodkisten/error-catcher/browser",
  );
  validateDsn(config.dsn);
  return {
    name: "orb-error-catcher",
    transformIndexHtml: {
      order: "pre" as const,
      async handler() {
        const result = await build({
          stdin: {
            contents: `import { installBrowserErrorCatcher } from ${JSON.stringify(entry)}; installBrowserErrorCatcher(${JSON.stringify(config)});`,
            resolveDir: new URL(".", import.meta.url).pathname,
            loader: "ts",
          },
          bundle: true,
          write: false,
          format: "iife",
          platform: "browser",
          minify: true,
          target: "es2022",
        });
        return [
          {
            tag: "script",
            attrs: {
              "data-orb-error-catcher": "true",
              ...(nonce ? { nonce } : {}),
            },
            children: result.outputFiles[0].text.replace(
              /<\/script/gi,
              "<\\/script",
            ),
            injectTo: "head-prepend" as const,
          },
        ];
      },
    },
  };
}
