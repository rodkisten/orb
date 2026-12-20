import { randomUUID } from "node:crypto";

// Exclusive in-process ownership. Transport authentication is a separate boundary.
export class SessionLease {
  #lease = null;
  #active = 0;
  #clock;
  constructor(clock = Date.now) {
    this.#clock = clock;
  }
  acquire(ttlMs = 300000) {
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > 900000)
      throw new Error("Invalid lease TTL");
    if (this.#active || this.status().mode === "automation")
      throw new Error("Session busy");
    const token = randomUUID();
    this.#lease = { token, expiresAt: this.#clock() + ttlMs };
    return token;
  }
  status() {
    const valid = this.#lease && this.#lease.expiresAt > this.#clock();
    return {
      mode: valid ? "automation" : this.#active ? "draining" : "manual",
      active: this.#active,
      expiresAt: valid ? this.#lease.expiresAt : null,
    };
  }
  async run(token, operation) {
    if (
      !this.#lease ||
      this.#lease.token !== token ||
      this.status().mode !== "automation"
    )
      throw new Error("Lease required");
    if (this.#active) throw new Error("Operation in progress");
    this.#active++;
    try {
      return await operation();
    } finally {
      this.#active--;
    }
  }
  takeover() {
    this.#lease = null;
    return this.status();
  }
}
