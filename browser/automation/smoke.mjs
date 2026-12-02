import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Disposable offline session; never open the interactive Chrome profile.
const profile = await mkdtemp(join(tmpdir(), "orb-browser-"));
let context;
try {
  context = await chromium.launchPersistentContext(profile, {
    executablePath: "/usr/bin/google-chrome-stable",
    chromiumSandbox: true,
    headless: true,
    timeout: 30000,
    serviceWorkers: "block",
  });
  await context.route("**/*", (route) => route.abort());
  const page = await context.newPage();
  const messages = [];
  page.on("console", (message) => messages.push(message.text()));
  await page.setContent(
    "<h1>ORBrowser</h1><button>Test</button><script>console.log('ready')</script>",
  );
  await page.getByRole("button").click();
  assert.equal(await page.locator("h1").textContent(), "ORBrowser");
  assert.ok(messages.includes("ready"));
  const screenshot = await page.screenshot({ timeout: 10000 });
  assert.ok(screenshot.length > 0);
  console.log(
    JSON.stringify({
      healthy: true,
      dom: true,
      console: true,
      screenshotBytes: screenshot.length,
    }),
  );
} finally {
  try {
    await context?.close();
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
}
