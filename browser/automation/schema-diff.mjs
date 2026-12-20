export function diffSchemas(before, after) {
  const changes = [];

  function add(path, kind, compatibility) {
    changes.push({ path, kind, compatibility });
  }

  function visit(a, b, path) {
    if (a.truncated || b.truncated) {
      add(path, "incomplete-evidence", "unknown");
    }

    if (a.type === "unknown" || b.type === "unknown") {
      add(path, "unknown-type", "unknown");
      return;
    }

    if (a.type !== b.type) {
      add(path, "type-changed", "potentially-breaking");
      return;
    }

    if (a.type === "object") {
      for (const key of Object.keys(a.fields).sort()) {
        if (!Object.hasOwn(b.fields, key)) {
          add(`${path}.${key}`, "field-not-observed", "potentially-breaking");
        } else {
          visit(a.fields[key], b.fields[key], `${path}.${key}`);
        }
      }

      for (const key of Object.keys(b.fields).sort()) {
        if (!Object.hasOwn(a.fields, key)) {
          add(`${path}.${key}`, "field-added", "additive");
        }
      }
    }

    if (a.type === "array") {
      const previous = new Set(a.items.map((x) => JSON.stringify(x)));
      const current = new Set(b.items.map((x) => JSON.stringify(x)));

      if (
        previous.size !== current.size ||
        [...previous].some((x) => !current.has(x))
      ) {
        add(`${path}[]`, "variants-changed", "unknown");
      }
    }
  }

  visit(before, after, "$");

  return {
    status: changes.some(
      (change) => change.compatibility === "potentially-breaking",
    )
      ? "potentially-breaking"
      : changes.some((change) => change.compatibility === "unknown")
        ? "unknown"
        : changes.length
          ? "additive"
          : "unchanged",
    changes,
  };
}
