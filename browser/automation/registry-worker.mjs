import { parentPort, workerData } from "node:worker_threads";
import { dirname, join } from "node:path";
import { createDomMemory } from "./dom-memory-runtime.mjs";
import { createPersistentRegistry } from "./persistent-registry.mjs";

const registry = createPersistentRegistry(workerData.path, workerData.options);
const domMemory = createDomMemory(
  workerData.domPath ??
    (workerData.path === ":memory:"
      ? ":memory:"
      : join(dirname(workerData.path), "dom-memory.sqlite")),
);

function health() {
  return {
    ...registry.health(),
    domMemory: domMemory.health(),
  };
}

parentPort.postMessage({
  type: "ready",
  health: health(),
});

parentPort.on("message", (message) => {
  const { id, operation, payload } = message;
  try {
    let result;

    switch (operation) {
      case "observe":
        result = registry.observe(payload);
        break;
      case "summary":
        result = registry.summary();
        break;
      case "page":
        result = registry.page(payload);
        break;
      case "history":
        result = registry.history(payload);
        break;
      case "diff":
        result = registry.diff(payload);
        break;
      case "dom-observe":
        result = domMemory.observe(payload);
        break;
      case "dom-batch":
        result = domMemory.observeBatch(payload);
        break;
      case "dom-summary":
        result = domMemory.summary();
        break;
      case "dom-page":
        result = domMemory.page(payload);
        break;
      case "dom-diff":
        result = domMemory.diff();
        break;
      case "close":
        domMemory.close();
        registry.close();
        result = true;
        break;
      default:
        throw new Error("Unsupported operation");
    }

    parentPort.postMessage({
      id,
      ok: true,
      result,
      health: health(),
    });

    if (operation === "close") parentPort.close();
  } catch {
    parentPort.postMessage({
      id,
      ok: false,
      health: health(),
    });
  }
});
