import { createErrorCatcher, type ErrorCatcherOptions } from "./index";
import { installBrowserErrorCatcher } from "./browser";

export function errorCatcher(options: Omit<ErrorCatcherOptions, "transport"> & { nonce?: string }) {
  const { nonce, ...config } = options;
  // Validate configuration at build time without sending events.
  createErrorCatcher(config);
  const serialize = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");
  return {
    name: "orb-error-catcher",
    transformIndexHtml: {
      order: "pre" as const,
      handler() {
        // Keep the inline bootstrap self-contained and independent of the application bundle.
        const source = `(()=>{const createErrorCatcher=${createErrorCatcher.toString()};const installed=new WeakMap();const installBrowserErrorCatcher=${installBrowserErrorCatcher.toString()};installBrowserErrorCatcher(${serialize(config)});})();`;
        return [{
          tag: "script",
          attrs: { "data-orb-error-catcher": "true", ...(nonce ? { nonce } : {}) },
          children: source.replace(/<\/script/gi, "<\\/script"),
          injectTo: "head-prepend" as const,
        }];
      },
    },
  };
}
