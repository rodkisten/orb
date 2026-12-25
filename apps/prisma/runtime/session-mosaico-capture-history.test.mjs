import assert from "node:assert/strict";
import test from "node:test";
import { resolveHistoryTab } from "./session-mosaico-capture-history.mjs";

const origin = "https://x.com";

function element(textContent, attrs = {}, excluded = false) {
  return {
    textContent,
    getAttribute: (name) => attrs[name] ?? null,
    closest: () => (excluded ? {} : null),
  };
}

function resolve(...elements) {
  return resolveHistoryTab({ querySelectorAll: () => elements }, origin);
}

test("recognizes duplicate equivalent active tab indicators", () => {
  assert.equal(
    resolve(element("Bookmarks"), element("Itens salvos")),
    "bookmarks",
  );
});

test("recognizes explicit selected link destination", () => {
  assert.equal(
    resolve(element("", { href: "/i/history/bookmarks" })),
    "bookmarks",
  );
});

test("recognizes accessible labels", () => {
  assert.equal(resolve(element("", { "aria-label": "Curtidas" })), "likes");
});

test("rejects conflicting active tab evidence", () => {
  assert.equal(resolve(element("Likes"), element("Bookmarks")), "");
});

test("rejects contradictory link and label evidence", () => {
  assert.equal(resolve(element("Likes", { href: "/i/bookmarks" })), "");
});

test("generic history destination is insufficient", () => {
  assert.equal(resolve(element("", { href: "/i/history" })), "");
});

test("ignores foreign navigation origins", () => {
  assert.equal(
    resolve(
      element("", {
        href: "https://example.com/i/bookmarks",
      }),
    ),
    "",
  );
});

test("ignores hidden and extension-owned indicators", () => {
  assert.equal(resolve(element("Bookmarks", {}, true)), "");
});

test("resolver remains usable after browser serialization", () => {
  const browserResolver = Function(
    `return (${resolveHistoryTab.toString()})`,
  )();

  assert.equal(
    browserResolver(
      {
        querySelectorAll: () => [element("Bookmarks")],
      },
      origin,
    ),
    "bookmarks",
  );
});
