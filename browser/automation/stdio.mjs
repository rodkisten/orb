import { once } from "node:events";
import { dispatch } from "./protocol.mjs";

// One request at a time, bounded frames, no listening sockets.
export async function serve(controller, input, output) {
  let chunks = [];
  let size = 0;
  let sessionId;
  const write = async (value) => {
    if (!output.write(JSON.stringify(value) + "\n"))
      await once(output, "drain");
  };
  const handle = async (line) => {
    let requestId = null;
    try {
      const envelope = JSON.parse(line);
      if (
        !envelope ||
        typeof envelope !== "object" ||
        Array.isArray(envelope) ||
        Object.keys(envelope).length !== 2 ||
        typeof envelope.requestId !== "string" ||
        envelope.requestId.length > 128 ||
        !Object.hasOwn(envelope, "request")
      )
        throw new Error("Invalid envelope");
      requestId = envelope.requestId;
      const request = envelope.request;
      if (
        request?.operation !== "create" &&
        (!sessionId || request?.params?.id !== sessionId)
      )
        throw new Error("Unknown session");
      const result = await dispatch(controller, request);
      if (request.operation === "create") sessionId = result.result;
      if (request.operation === "close") sessionId = undefined;
      await write({ requestId, ok: true, ...result });
    } catch {
      await write({
        requestId,
        ok: false,
        error: "Operation rejected or failed",
      });
    }
  };
  try {
    for await (const raw of input) {
      const chunk = Buffer.from(raw);
      let start = 0;
      for (let i = 0; i <= chunk.length; i++) {
        if (i !== chunk.length && chunk[i] !== 10) continue;
        const part = chunk.subarray(start, i);
        size += part.length;
        if (size > 524288) throw new Error("Frame too large");
        chunks.push(part);
        if (i < chunk.length) {
          await handle(Buffer.concat(chunks).toString("utf8"));
          chunks = [];
          size = 0;
        }
        start = i + 1;
      }
    }
    if (size) throw new Error("Incomplete frame");
  } finally {
    if (sessionId) await controller.close(sessionId).catch(() => {});
  }
}
