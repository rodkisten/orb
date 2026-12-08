import { defineConfig, loadEnv } from "vite";
import { errorCatcher } from "@rodkisten/error-catcher/vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ mode }) => {
  const dsn = loadEnv(mode, ".", "RUSTRAK_").RUSTRAK_DSN;
  return {
    plugins: [
      ...(dsn ? [errorCatcher({ dsn, environment: mode })] : []),
      react(),
      tailwindcss(),
    ],
    // The separate Next.js project in apps/ has its own Tailwind PostCSS config.
    css: { postcss: { plugins: [] } },
    server: {
      proxy: { "/v1": { target: "http://localhost:8787", changeOrigin: true } },
    },
  };
});
