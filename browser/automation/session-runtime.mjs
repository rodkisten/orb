import { chromium } from "playwright";
import { startSessionService } from "./session-service.mjs";
import { loadMosaicoAuthorizer } from "./session-mosaico-auth.mjs";

const SOCKET_PATH = "/run/prisma/sessions.sock";
const MEMORY_PATH = "/run/prisma/dom-memory.sqlite";
const REGISTRY_PATH = "/run/prisma/network-registry/contracts.sqlite";
const CDP_ENDPOINT = "http://127.0.0.1:9222";

async function connectBrowser() {
  const browser = await chromium.connectOverCDP(CDP_ENDPOINT, {
    timeout: 10000,
  });

  const [context] = browser.contexts();

  if (!context) {
    throw new Error("Shared browser context unavailable");
  }

  return { browser, context };
}

async function main() {
  const { browser, context } = await connectBrowser();

  const service = await startSessionService({
    context,
    path: SOCKET_PATH,
    memoryPath: MEMORY_PATH,
    registryPath: REGISTRY_PATH,
    mosaicoAuthorization: await loadMosaicoAuthorizer(),
    daemonOptions: {
      ttlMs: 300000,
      maxSessions: 8,
      sweepMs: 5000,
    },
  });

  let shutdown;

  function stop(code = 0) {
    shutdown ??= service
      .close()
      .then(() => process.exit(code))
      .catch(() => process.exit(1));

    return shutdown;
  }

  process.once("SIGTERM", () => stop());
  process.once("SIGINT", () => stop());

  browser.once("disconnected", () => stop(1));

  console.log(
    JSON.stringify({
      event: "prisma.session.ready",
      transport: "unix",
      browser: "shared-cdp",
      memory: "sqlite",
      capacity: 8,
    }),
  );
}

main().catch(() => {
  console.error(
    JSON.stringify({
      event: "prisma.session.start_failed",
    }),
  );

  process.exit(1);
});
