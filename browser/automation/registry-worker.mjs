import { parentPort, workerData } from 'node:worker_threads';
import { createPersistentRegistry } from './persistent-registry.mjs';

const registry = createPersistentRegistry(workerData.path, workerData.options);

parentPort.postMessage({
  type: 'ready',
  health: registry.health(),
});

parentPort.on('message', (message) => {
  const { id, operation, payload } = message;
  try {
    let result;

    switch (operation) {
      case 'observe':
        result = registry.observe(payload);
        break;
      case 'summary':
        result = registry.summary();
        break;
      case 'page':
        result = registry.page(payload);
        break;
      case 'close':
        registry.close();
        result = true;
        break;
      default:
        throw new Error('Unsupported operation');
    }

    parentPort.postMessage({
      id,
      ok: true,
      result,
      health: registry.health(),
    });

    if (operation === 'close') parentPort.close();
  } catch {
    parentPort.postMessage({
      id,
      ok: false,
      health: registry.health(),
    });
  }
});
