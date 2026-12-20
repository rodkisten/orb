import test from "node:test";
import assert from "node:assert/strict";
import { loadModule } from "./load-worker.mjs";
const { validWaveform } = await loadModule(
  new URL("../src/waveform.ts", import.meta.url),
);
test("validates versioned waveform and bounded peaks", () => {
  const value = {
    schemaVersion: 1,
    sampleRate: 8000,
    durationMs: 1000,
    peaks: Array(1024).fill(42),
  };
  assert.equal(validWaveform(value), true);
  assert.equal(validWaveform({ ...value, peaks: [42] }), false);
  assert.equal(
    validWaveform({ ...value, peaks: Array(1024).fill(256) }),
    false,
  );
  assert.equal(validWaveform({ ...value, durationMs: 1800001 }), false);
});
