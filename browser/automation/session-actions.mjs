import { ProtocolError } from "./session-protocol.mjs";

const TIMEOUT = 5000;

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function executeSessionAction(page, signal, params) {
  signal.throwIfAborted();

  let result;

  switch (params.action) {
    case "navigate":
      await page.goto(params.url, {
        waitUntil: "domcontentloaded",
        timeout: 15000,
      });
      result = { navigated: true };
      break;

    case "snapshot":
      result = {
        snapshot: (
          await page.locator("body").ariaSnapshot({
            timeout: TIMEOUT,
          })
        ).slice(0, 32768),
      };
      break;

    case "wait":
      await sleep(params.ms, signal);
      result = { waited: true, ms: params.ms };
      break;

    case "click":
      await page.locator(params.selector).click({
        timeout: TIMEOUT,
      });
      result = { clicked: true };
      break;

    case "fill":
      await page
        .locator(params.selector)
        .fill(params.value, { timeout: TIMEOUT });
      result = { filled: true };
      break;

    case "scroll":
      await page.bringToFront();
      await page.mouse.wheel(0, params.deltaY);
      result = { scrolled: true, deltaY: params.deltaY };
      break;

    case "activate":
      await page.bringToFront();
      result = { activated: true };
      break;

    default:
      throw new ProtocolError("UNSUPPORTED_ACTION", "Unsupported action");
  }

  signal.throwIfAborted();

  return result;
}

// Ordered, bounded batch of safe actions executed under a single session lock.
// Element-targeted actions (click/fill) are excluded: they must be interleaved
// with fresh snapshots to keep semantic references valid, so they stay single-
// step. Each step runs the same executeSessionAction, so cancellation and error
// taxonomy are identical to individual actions.
const BATCHABLE_ACTIONS = new Set([
  "navigate",
  "wait",
  "scroll",
  "activate",
  "snapshot",
]);

export async function executeSessionBatch(
  page,
  signal,
  params,
  action = executeSessionAction,
) {
  const steps = params.steps;

  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 32) {
    throw new ProtocolError("INVALID_REQUEST", "Invalid batch");
  }

  const results = [];

  for (const step of steps) {
    if (!BATCHABLE_ACTIONS.has(step?.action)) {
      throw new ProtocolError(
        "UNSUPPORTED_ACTION",
        "Action not allowed in batch",
      );
    }

    results.push(await action(page, signal, step));
  }

  signal.throwIfAborted();

  return { results };
}
