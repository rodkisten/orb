import test from "node:test";
import assert from "node:assert/strict";
import {
  automationProfile,
  automationUrl,
  manualProfile,
} from "../../../browser/session-policy.mjs";

test("automation profiles never reuse the manual profile", () => {
  assert.equal(
    automationProfile("default"),
    "/data/profiles/automation/default",
  );
  assert.notEqual(automationProfile("default"), manualProfile);
  for (const id of ["../default", "/default", "", "a/b", "a".repeat(65)]) {
    assert.throws(() => automationProfile(id));
  }
});
test("only HTTP navigation without embedded credentials is accepted", () => {
  assert.equal(automationUrl("https://example.com"), "https://example.com/");
  for (const url of [
    "file:///etc/passwd",
    "javascript:alert(1)",
    "https://a:b@example.com",
  ]) {
    assert.throws(() => automationUrl(url));
  }
});
