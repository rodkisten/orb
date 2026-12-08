function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function decode(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

export async function restToolResponse(response: Response): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  const envelope = record(await response.json().catch(() => null));
  if (!envelope)
    return Response.json(
      { error: "Invalid MCP response" },
      { status: 502, headers },
    );
  const rpcError = record(envelope.error);
  if (rpcError) {
    const status =
      rpcError.code === -32602 || rpcError.code === -32600
        ? 400
        : rpcError.code === -32601
          ? 404
          : 502;
    return Response.json(
      { error: rpcError.message, code: rpcError.code, data: rpcError.data },
      { status, headers },
    );
  }
  const result = record(envelope.result);
  if (!result)
    return Response.json(
      { error: "Missing tool result" },
      { status: 502, headers },
    );
  const parts = Array.isArray(result.content)
    ? result.content.map((part: unknown) => {
        const item = record(part);
        return item?.type === "text" ? decode(item.text) : part;
      })
    : [];
  const payload =
    result.structuredContent ?? (parts.length === 1 ? parts[0] : parts);
  const candidate = record(payload)?.status;
  const status =
    result.isError === true
      ? typeof candidate === "number" &&
        Number.isInteger(candidate) &&
        candidate >= 400 &&
        candidate <= 599
        ? candidate
        : 422
      : 200;
  return Response.json(payload ?? null, { status, headers });
}
