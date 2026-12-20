const fieldName = /^[A-Za-z_][A-Za-z0-9_]{0,79}$/;

export function inferSchema(
  value,
  { maxDepth = 8, maxFields = 64, maxItems = 32, maxNodes = 2048 } = {},
) {
  for (const limit of [maxDepth, maxFields, maxItems, maxNodes]) {
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new RangeError("Invalid inference limit");
    }
  }

  if (maxDepth > 16 || maxFields > 256 || maxItems > 256 || maxNodes > 8192)
    throw new RangeError("Excessive inference limit");

  let remaining = maxNodes;
  const ancestors = new WeakSet();

  function visit(input, depth) {
    if (--remaining < 0 || depth > maxDepth) {
      return { type: "unknown", truncated: true };
    }

    if (input === null) return { type: "null" };

    if (typeof input === "number") {
      return {
        type: Number.isFinite(input) ? "number" : "unknown",
      };
    }

    if (typeof input === "string") return { type: "string" };
    if (typeof input === "boolean") return { type: "boolean" };

    if (typeof input !== "object") return { type: "unknown" };

    if (ancestors.has(input)) {
      return { type: "unknown", truncated: true };
    }

    ancestors.add(input);

    try {
      if (Array.isArray(input)) {
        const variants = new Map();

        for (const item of input.slice(0, maxItems)) {
          const schema = visit(item, depth + 1);
          variants.set(JSON.stringify(schema), schema);
        }

        return {
          type: "array",
          items: [...variants.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([, schema]) => schema),
          truncated: input.length > maxItems,
        };
      }

      const prototype = Object.getPrototypeOf(input);
      if (prototype !== Object.prototype && prototype !== null) {
        return { type: "unknown" };
      }

      const keys = Object.keys(input)
        .filter((key) => fieldName.test(key))
        .filter(
          (key) => !["__proto__", "constructor", "prototype"].includes(key),
        )
        .sort();

      const fields = Object.create(null);

      for (const key of keys.slice(0, maxFields)) {
        const descriptor = Object.getOwnPropertyDescriptor(input, key);

        fields[key] =
          descriptor && "value" in descriptor
            ? visit(descriptor.value, depth + 1)
            : { type: "unknown" };
      }

      return {
        type: "object",
        fields,
        truncated: keys.length > maxFields,
      };
    } finally {
      ancestors.delete(input);
    }
  }

  return visit(value, 0);
}
