function text(value, limit = 512) {
  return typeof value === "string" ? value.trim().slice(0, limit) : null;
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function boolean(value) {
  return typeof value === "boolean" ? value : null;
}

function imageUrl(value) {
  if (typeof value !== "string") return null;

  try {
    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      url.hostname !== "pbs.twimg.com" ||
      url.username ||
      url.password
    ) {
      return null;
    }

    return url.href;
  } catch {
    return null;
  }
}

export function normalizeList(value) {
  if (!value || typeof value !== "object") {
    return null;
  }

  const id = value.id_str ?? value.rest_id;
  const name = text(value.name, 256);

  if (typeof id !== "string" || !/^[0-9]{1,24}$/.test(id) || !name) {
    return null;
  }

  return {
    id,
    name,
    description: text(value.description, 4096),
    url: `https://x.com/i/lists/${id}`,
    coverUrl: imageUrl(
      value.custom_banner_media?.media_info?.original_img_url ??
        value.default_banner_media?.media_info?.original_img_url ??
        value.banner_url,
    ),
    memberCount: count(value.member_count),
    subscriberCount: count(value.subscriber_count),
    private: boolean(value.private),
    owned: boolean(value.is_owner),
    pinned: boolean(value.pinned),
  };
}

function mergeList(previous, next) {
  if (!previous) return next;

  return Object.fromEntries(
    Object.entries(next).map(([key, value]) => [
      key,
      value ?? previous[key] ?? null,
    ]),
  );
}

function inspectNode(node, lists, cursors) {
  if (node.__typename === "List") {
    const list = normalizeList(node);

    if (list) {
      lists.set(list.id, mergeList(lists.get(list.id), list));
    }
  }

  if (
    node.cursorType === "Bottom" &&
    typeof node.value === "string" &&
    node.value.length <= 4096
  ) {
    cursors.add(node.value);
  }
}

export function extractLists(payload) {
  const lists = new Map();
  const cursors = new Set();
  const pending = [payload];
  let inspected = 0;

  while (pending.length > 0) {
    if (++inspected > 100000) {
      throw new Error("X lists response exceeds inspection limit");
    }

    const node = pending.pop();

    if (!node || typeof node !== "object") {
      continue;
    }

    inspectNode(node, lists, cursors);

    for (const value of Object.values(node)) {
      if (value && typeof value === "object") {
        pending.push(value);
      }
    }
  }

  return {
    lists: [...lists.values()],
    cursors: [...cursors],
  };
}

export function mergeListPages(pages) {
  const lists = new Map();

  for (const page of pages) {
    for (const list of page.lists) {
      lists.set(list.id, mergeList(lists.get(list.id), list));
    }
  }

  return [...lists.values()].sort((left, right) =>
    left.name.localeCompare(right.name),
  );
}
