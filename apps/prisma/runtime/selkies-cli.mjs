import { chromium } from "playwright";
import { runBatch } from "./selkies-batch.mjs";

async function main() {
  let raw = "";

  for await (const chunk of process.stdin) {
    raw += chunk.toString("utf8");

    if (Buffer.byteLength(raw) > 65536) {
      throw new Error("Batch too large");
    }
  }

  const input = JSON.parse(raw);

  const browser = await chromium.connectOverCDP(
    "http://127.0.0.1:9222",
    { timeout: 5000 },
  );

  const context = browser.contexts()[0];

  if (!context) {
    throw new Error("Chrome context unavailable");
  }

  const result = await runBatch(context, input);

  await new Promise(resolve => {
    process.stdout.write(
      JSON.stringify(result) + "\n",
      resolve,
    );
  });

  return result.ok ? 0 : 1;
}

try {
  // Terminate this CDP client, not the shared browser.
  // Never call browser.close() on the remote instance.
  process.exit(await main());
} catch {
  console.error(
    JSON.stringify({
      ok: false,
      error: "Prisma batch unavailable",
    }),
  );

  process.exit(1);
}
