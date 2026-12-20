// Private process-local protocol; transport and authentication are separate.
const operations = Object.freeze({
  create: [],
  fixture: ["id", "html"],
  snapshot: ["id"],
  click: ["id", "selector"],
  fill: ["id", "selector", "value"],
  screenshot: ["id"],
  console: ["id"],
  network: ["id"],
  close: ["id"],
});
const limits = { id: 36, html: 65536, selector: 512, value: 8192 };

export async function dispatch(controller, request) {
  if (!request || typeof request !== "object" || Array.isArray(request))
    throw new Error("Invalid request");
  const { operation, params } = request;
  if (typeof operation !== "string" || !Object.hasOwn(operations, operation))
    throw new Error("Unsupported operation");
  if (
    Object.keys(request).some((key) => !["operation", "params"].includes(key))
  )
    throw new Error("Unexpected request field");
  const fields = operations[operation];
  if (
    !params ||
    typeof params !== "object" ||
    Array.isArray(params) ||
    Object.keys(params).length !== fields.length
  )
    throw new Error("Invalid parameters");
  for (const field of fields) {
    if (
      !Object.hasOwn(params, field) ||
      typeof params[field] !== "string" ||
      params[field].length > limits[field]
    )
      throw new Error("Invalid parameter: " + field);
  }
  if (
    fields.includes("id") &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
      params.id,
    )
  )
    throw new Error("Invalid session ID");
  const result = await controller[operation](
    ...fields.map((field) => params[field]),
  );
  if (operation === "screenshot")
    return { mimeType: "image/png", data: result.toString("base64") };
  return { result: result ?? null };
}
