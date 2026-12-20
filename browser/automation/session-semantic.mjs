import { randomUUID } from "node:crypto";
import { ProtocolError } from "./session-protocol.mjs";

const SELECTOR = [
  "button",
  "a[href]",
  "input:not([type=hidden])",
  "textarea",
  "select",
  "[role=button]",
  "[role=link]",
  "[role=textbox]",
  "[role=checkbox]",
  "[role=radio]",
  "[role=combobox]",
  "[role=switch]",
  "[contenteditable=true]",
].join(",");

async function inspect(handle) {
  return handle.evaluate((element) => {
    const tag = element.tagName.toLowerCase();
    const type = element.getAttribute("type");

    const implicit = {
      button: "button",
      a: "link",
      textarea: "textbox",
      select: "combobox",
    };

    let role = element.getAttribute("role");

    if (!role) {
      role = implicit[tag] ?? "other";

      if (tag === "input") {
        role = ["checkbox", "radio"].includes(type)
          ? type
          : ["submit", "button", "reset"].includes(type)
            ? "button"
            : "textbox";
      }

      if (element.isContentEditable) {
        role = "textbox";
      }
    }

    return {
      role,
      disabled:
        element.matches(":disabled") ||
        element.getAttribute("aria-disabled") === "true",
      connected: element.isConnected,
      name: (element.getAttribute("aria-label") || element.textContent || "")
        .trim()
        .slice(0, 160),
    };
  });
}

async function disposeEntries(entries) {
  await Promise.allSettled(entries.map(({ handle }) => handle.dispose()));
}

function stale() {
  return new ProtocolError(
    "STALE_REFERENCE",
    "Capture a fresh semantic snapshot",
  );
}

async function collect(page) {
  const locator = page.locator(SELECTOR);
  const count = Math.min(await locator.count(), 256);
  const entries = [];

  try {
    for (let index = 0; index < count; index++) {
      const handle = await locator.nth(index).elementHandle({ timeout: 1000 });

      if (!handle) continue;

      try {
        const metadata = await inspect(handle);

        if (!metadata.connected) {
          await handle.dispose();
          continue;
        }

        entries.push({
          handle,
          metadata,
          ref: `e${entries.length + 1}`,
        });
      } catch (error) {
        await handle.dispose();
        throw error;
      }
    }

    return entries;
  } catch (error) {
    await disposeEntries(entries);
    throw error;
  }
}

export function createSemanticMemory(memory) {
  const snapshots = new Map();

  async function invalidate(sessionId) {
    const previous = snapshots.get(sessionId);
    snapshots.delete(sessionId);

    if (previous) {
      await disposeEntries(previous.entries);
    }
  }

  return {
    async snapshot(sessionId, page, signal) {
      await invalidate(sessionId);

      signal.throwIfAborted();

      const entries = await collect(page);

      try {
        signal.throwIfAborted();

        const stored = memory.observe(
          sessionId,
          entries.map(({ metadata }) => metadata),
        );

        const token = randomUUID();

        snapshots.set(sessionId, {
          token,
          version: stored.version,
          entries,
          page,
          url: page.url(),
        });

        return {
          version: stored.version,
          fingerprint: stored.fingerprint,
          token,
          changed: stored.changed,
          elements: entries.map(({ ref, metadata }) => ({
            ref,
            role: metadata.role,
            name: metadata.name,
            disabled: metadata.disabled,
          })),
        };
      } catch (error) {
        await disposeEntries(entries);
        throw error;
      }
    },

    async act(sessionId, page, signal, params) {
      const snapshot = snapshots.get(sessionId);

      if (
        !snapshot ||
        snapshot.token !== params.token ||
        snapshot.page !== page ||
        snapshot.url !== page.url()
      ) {
        throw stale();
      }

      const entry = snapshot.entries.find((item) => item.ref === params.ref);

      if (!entry) throw stale();

      try {
        signal.throwIfAborted();

        const current = await inspect(entry.handle).catch(() => null);

        if (
          !current ||
          !current.connected ||
          current.disabled ||
          current.role !== entry.metadata.role ||
          current.name !== entry.metadata.name
        ) {
          throw stale();
        }

        if (params.action === "click") {
          await entry.handle.click({
            timeout: 5000,
          });
        } else {
          await entry.handle.fill(params.value, {
            timeout: 5000,
          });
        }

        signal.throwIfAborted();

        return {
          performed: true,
          ref: params.ref,
        };
      } finally {
        await invalidate(sessionId);
      }
    },

    invalidate,

    async retain(sessionIds) {
      const active = new Set(sessionIds);

      await Promise.all(
        [...snapshots.keys()].filter((id) => !active.has(id)).map(invalidate),
      );
    },

    async close() {
      await Promise.all([...snapshots.keys()].map(invalidate));
    },
  };
}
