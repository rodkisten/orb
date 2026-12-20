import { acquireProfile } from "./profile-store.mjs";
import { observeNetwork } from "./network-contract.mjs";
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Process-local controller for an offline, single-tenant worker.
// Network isolation must also be enforced by the container.
export class BrowserController {
  #sessions = new Map();
  #busy = false;
  #ttl;
  #persistent;

  constructor({ ttlMs = 300000, persistentProfile = null } = {}) {
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 100 || ttlMs > 900000)
      throw new Error("Invalid session TTL");
    this.#ttl = ttlMs;
    this.#persistent = persistentProfile;
  }

  async create() {
    if (this.#busy || this.#sessions.size)
      throw new Error("Session capacity reached");
    this.#busy = true;
    let profile;
    let context;
    let ownership;
    try {
      if (this.#persistent) {
        ownership = await acquireProfile(
          this.#persistent.root,
          this.#persistent.name,
        );
        profile = ownership.profile;
      } else {
        profile = await mkdtemp(join(tmpdir(), "orb-browser-"));
      }
      context = await chromium.launchPersistentContext(profile, {
        executablePath:
          process.env.ORB_BROWSER_EXECUTABLE || "/usr/bin/google-chrome-stable",
        chromiumSandbox: true,
        headless: true,
        timeout: 30000,
        serviceWorkers: "block",
        viewport: { width: 1280, height: 720 },
        acceptDownloads: false,
      });
      await context.route("**/*", (route) => route.abort());
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      const cdp = await context.newCDPSession(page);
      const network = observeNetwork(cdp);
      await cdp.send("Network.enable");
      const id = randomUUID();
      const logs = [];
      page.on("console", (message) => {
        logs.push({
          type: message.type(),
          text: message.text().slice(0, 2048),
        });
        if (logs.length > 100) logs.shift();
      });
      const session = {
        context,
        page,
        profile,
        ownership,
        logs,
        network,
        tail: Promise.resolve(),
        closing: false,
        pending: 0,
        timer: null,
      };
      this.#sessions.set(id, session);
      session.timer = setTimeout(() => {
        void this.close(id).catch(() => {});
      }, this.#ttl);
      session.timer.unref();
      return id;
    } catch (error) {
      await context?.close();
      if (ownership) await ownership.release();
      else if (profile) await rm(profile, { recursive: true, force: true });
      throw error;
    } finally {
      this.#busy = false;
    }
  }

  #run(id, operation) {
    const session = this.#sessions.get(id);
    if (!session || session.closing)
      throw new Error("Unknown or closing session");
    if (session.pending >= 8) throw new Error("Session queue full");
    session.pending++;
    const result = session.tail
      .then(() => operation(session))
      .finally(() => {
        session.pending--;
      });
    session.tail = result.catch(() => {});
    return result;
  }

  fixture(id, html) {
    if (typeof html !== "string" || html.length > 65536)
      throw new Error("Invalid fixture");
    return this.#run(id, ({ page }) =>
      page.setContent(html, { timeout: 5000 }),
    );
  }

  snapshot(id) {
    return this.#run(id, async ({ page }) =>
      (await page.locator("body").ariaSnapshot({ timeout: 5000 })).slice(
        0,
        32768,
      ),
    );
  }

  click(id, selector) {
    if (typeof selector !== "string" || selector.length > 512)
      throw new Error("Invalid selector");
    return this.#run(id, ({ page }) =>
      page.locator(selector).click({ timeout: 5000 }),
    );
  }

  fill(id, selector, value) {
    if (
      typeof selector !== "string" ||
      selector.length > 512 ||
      typeof value !== "string" ||
      value.length > 8192
    )
      throw new Error("Invalid input");
    return this.#run(id, ({ page }) =>
      page.locator(selector).fill(value, { timeout: 5000 }),
    );
  }

  screenshot(id) {
    return this.#run(id, ({ page }) =>
      page.screenshot({ timeout: 5000, type: "png" }),
    );
  }

  console(id) {
    return this.#run(id, ({ logs }) => logs.map((entry) => ({ ...entry })));
  }

  network(id) {
    return this.#run(id, ({ network }) => network.snapshot());
  }

  async close(id) {
    const session = this.#sessions.get(id);
    if (!session || session.closing)
      throw new Error("Unknown or closing session");
    session.closing = true;
    clearTimeout(session.timer);
    let closed = false;
    try {
      await session.tail;
      session.network.close();
      await session.context.close();
      closed = true;
    } finally {
      try {
        if (closed) {
          if (session.ownership) await session.ownership.release();
          else await rm(session.profile, { recursive: true, force: true });
        }
      } finally {
        this.#sessions.delete(id);
      }
    }
  }
}
