import { SessionLease } from "./session-lease.mjs";
import { dispatch } from "./protocol.mjs";

// Transport-independent broker for the existing offline controller.
// Only an authenticated local owner may invoke lease management.
export class BrowserBroker {
  #controller;
  #lease = new SessionLease();
  constructor(controller) {
    this.#controller = controller;
  }
  acquire(ttlMs) {
    return this.#lease.acquire(ttlMs);
  }
  status() {
    return this.#lease.status();
  }
  takeover() {
    return this.#lease.takeover();
  }
  execute(token, request) {
    return this.#lease.run(token, () => dispatch(this.#controller, request));
  }
}
