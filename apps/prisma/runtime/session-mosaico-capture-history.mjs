export function resolveHistoryTab(root, origin) {
  const selected = root.querySelectorAll(
    '[role="tab"][aria-selected="true"], ' +
      '[role="tab"][data-state="active"], ' +
      'a[aria-current="page"], ' +
      'a[aria-current="true"]',
  );
  const kinds = new Set();

  function classify(value) {
    const label = String(value ?? "")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();

    if (/^(likes|curtidas|liked posts|me gusta)$/.test(label)) {
      return "likes";
    }

    if (
      /^(bookmarks|salvos|itens salvos|favoritos|saved posts|marcadores)$/.test(
        label,
      )
    ) {
      return "bookmarks";
    }

    return null;
  }

  for (const element of selected) {
    if (element.closest("#x3-root")) continue;

    if (element.closest('[hidden], [aria-hidden="true"]')) continue;

    const labels = [
      element.textContent,
      element.getAttribute("aria-label"),
      element.getAttribute("title"),
    ];

    for (const label of labels) {
      const kind = classify(label);

      if (kind) kinds.add(kind);
    }

    const href = element.getAttribute("href");

    if (!href) continue;

    try {
      const url = new URL(href, origin);

      if (url.origin !== origin) continue;

      const path = url.pathname.replace(/\/+$/, "");

      if (/^\/i\/(?:likes|history\/likes|bookmarks\/likes)$/.test(path)) {
        kinds.add("likes");
      }

      if (/^\/i\/(?:bookmarks|bookmarks\/all|history\/bookmarks)$/.test(path)) {
        kinds.add("bookmarks");
      }
    } catch {
      // Malformed navigation metadata is not evidence.
    }
  }

  return kinds.size === 1 ? [...kinds][0] : "";
}
