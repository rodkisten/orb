import { createBrowserEngine } from "./browser-engine.mjs";
import { SessionLease } from "./session-lease.mjs";

const MAX_STEPS = 24;
const MAX_TEXT = 4096;

const ACTIONS = new Set([
  "tabs",
  "open",
  "navigate",
  "snapshot",
  "click",
  "fill",
  "press",
  "scroll",
  "wait",
  "close",
]);

export function validateBatch(input) {
  if (!input || typeof input !== "object") {
    throw new Error("Invalid batch");
  }

  if (
    !Array.isArray(input.steps) ||
    input.steps.length < 1 ||
    input.steps.length > MAX_STEPS
  ) {
    throw new Error("Invalid step count");
  }

  for (const step of input.steps) {
    if (!step || !ACTIONS.has(step.action)) {
      throw new Error("Unsupported action");
    }

    if (step.action === "navigate") {
      const url = new URL(step.url);

      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password
      ) {
        throw new Error("Invalid navigation URL");
      }
    }

    if (["click", "fill", "press"].includes(step.action)) {
      if (
        !Number.isSafeInteger(step.ref) ||
        step.ref < 1 ||
        step.ref > 200
      ) {
        throw new Error("Invalid element reference");
      }
    }

    if (
      step.action === "fill" &&
      (
        typeof step.text !== "string" ||
        step.text.length > MAX_TEXT
      )
    ) {
      throw new Error("Invalid text");
    }

    if (
      step.action === "press" &&
      ![
        "Enter",
        "Escape",
        "Tab",
        "ArrowDown",
        "ArrowUp",
        "Backspace",
      ].includes(step.key)
    ) {
      throw new Error("Unsupported key");
    }

    if (
      step.action === "wait" &&
      (
        !Number.isSafeInteger(step.ms) ||
        step.ms < 0 ||
        step.ms > 3000
      )
    ) {
      throw new Error("Invalid wait duration");
    }

    if (
      step.action === "scroll" &&
      (
        !Number.isFinite(step.deltaY) ||
        Math.abs(step.deltaY) > 4096
      )
    ) {
      throw new Error("Invalid scroll distance");
    }
  }

  return input;
}

export function redact(value) {
  return String(value ?? "")
    .replace(
      /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
      "Bearer [redacted]",
    )
    .replace(
      /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
      "[redacted]",
    )
    .slice(0, 500);
}

export function safeUrl(value) {
  try {
    const url = new URL(value);

    if (!["http:", "https:"].includes(url.protocol)) {
      return url.protocol;
    }

    return url.origin + url.pathname;
  } catch {
    return "";
  }
}

// Chrome target identities survive separate batch processes. Never expose the CDP URL.
export async function listCaptureTabs(context) {
  return Promise.all(context.pages().map(async page => {
    const cdp = await context.newCDPSession(page);
    try {
      const { targetInfo } = await cdp.send("Target.getTargetInfo");
      const id = targetInfo?.targetId;
      if (typeof id !== "string" || !/^[\w-]{1,128}$/.test(id)) {
        throw new Error("Invalid Chrome target identity");
      }
      return {
        id,
        url: safeUrl(page.url()),
        title: redact(await page.title()),
      };
    } finally {
      await cdp.detach();
    }
  }));
}

const SELECTOR = [
  "a[href]",
  "button",
  "input:not([type=hidden])",
  "textarea",
  "select",
  "[role=button]",
  "[role=link]",
  "[contenteditable=true]",
].join(",");

async function semanticSnapshot(page) {
  const handles = await page.locator(SELECTOR)
    .elementHandles();

  const refs = new Map();
  const elements = [];

  for (const handle of handles.slice(0, 500)) {
    if (elements.length >= 200) break;

    try {
      if (!await handle.isVisible()) continue;

      const item = await handle.evaluate(element => {
        const type = element.getAttribute("type") ?? "";
        const label =
          element.getAttribute("aria-label") ||
          element.labels?.[0]?.textContent ||
          element.getAttribute("placeholder") ||
          element.textContent ||
          "";

        return {
          tag: element.localName,
          role: element.getAttribute("role"),
          type,
          label: label.trim().slice(0, 300),
          disabled: Boolean(element.disabled),
          sensitive: [
            "password",
            "hidden",
            "file",
          ].includes(type),
        };
      });

      const ref = elements.length + 1;

      refs.set(ref, handle);

      elements.push({
        ref,
        ...item,
        label: item.sensitive
          ? "[sensitive field]"
          : redact(item.label),
      });
    } catch {
      // Elements may disappear during rendering.
    }
  }

  for (const handle of handles) {
    if (![...refs.values()].includes(handle)) {
      await handle.dispose().catch(() => {});
    }
  }

  return {
    refs,
    snapshot: {
      url: safeUrl(page.url()),
      title: redact(await page.title()),
      elements,
      truncated: handles.length > elements.length,
    },
  };
}

export async function runBatch(context, rawInput) {
  const input = validateBatch(rawInput);
  const engine = createBrowserEngine(context);
  const lease = new SessionLease();
  const token = lease.acquire(120000);

  let page = null;
  let tab = null;
  let refs = new Map();

  const results = [];

  async function clearRefs() {
    for (const handle of refs.values()) {
      await handle.dispose().catch(() => {});
    }

    refs = new Map();
  }

  function requirePage() {
    if (!page || page.isClosed()) {
      throw new Error("Open an automation tab first");
    }
  }

  async function elementFor(ref) {
    const handle = refs.get(ref);

    if (!handle) {
      throw new Error("Refresh semantic snapshot");
    }

    const connected = await handle.evaluate(
      element => element.isConnected,
    );

    if (!connected) {
      throw new Error("Element reference expired");
    }

    return handle;
  }

  return lease.run(token, async () => {
    try {
      for (const [index, step] of input.steps.entries()) {
        const started = Date.now();
        let result;

        try {
          switch (step.action) {
            case "tabs":
              result = await listCaptureTabs(context);
              break;

            case "open": {
              if (page && !page.isClosed()) {
                throw new Error("Batch already owns a tab");
              }

              const before = new Set(context.pages());

              tab = await engine.open();

              const created = context.pages()
                .filter(candidate => !before.has(candidate));

              if (created.length !== 1) {
                throw new Error("Ambiguous new tab");
              }

              page = created[0];
              page.setDefaultTimeout(5000);
              result = { tab };
              break;
            }

            case "navigate":
              requirePage();
              await clearRefs();
              await engine.navigate(tab, step.url);
              result = { url: safeUrl(page.url()) };
              break;

            case "snapshot": {
              requirePage();
              await clearRefs();

              const captured = await semanticSnapshot(page);

              refs = captured.refs;
              result = captured.snapshot;
              break;
            }

            case "click": {
              requirePage();

              const handle = await elementFor(step.ref);

              await handle.click({ timeout: 5000 });
              await clearRefs();

              result = { clicked: true };
              break;
            }

            case "fill": {
              requirePage();

              const handle = await elementFor(step.ref);

              await handle.fill(step.text, {
                timeout: 5000,
              });

              result = { filled: true };
              break;
            }

            case "press": {
              requirePage();

              const handle = await elementFor(step.ref);

              await handle.press(step.key, {
                timeout: 5000,
              });

              await clearRefs();

              result = { pressed: true };
              break;
            }

            case "scroll":
              requirePage();
              await page.mouse.wheel(0, step.deltaY);
              result = { scrolled: true };
              break;

            case "wait":
              await new Promise(resolve =>
                setTimeout(resolve, step.ms),
              );

              result = { waitedMs: step.ms };
              break;

            case "close":
              requirePage();
              await clearRefs();
              await page.close();
              page = null;
              tab = null;
              result = { closed: true };
              break;
          }

          results.push({
            index,
            action: step.action,
            ok: true,
            durationMs: Date.now() - started,
            result,
          });
        } catch {
          results.push({
            index,
            action: step.action,
            ok: false,
            durationMs: Date.now() - started,
            error: "Browser action failed",
          });

          return {
            ok: false,
            results,
          };
        }
      }

      return {
        ok: true,
        results,
      };
    } finally {
      await clearRefs();

      if (page && !page.isClosed()) {
        await page.close().catch(() => {});
      }

      lease.takeover();
    }
  });
}
