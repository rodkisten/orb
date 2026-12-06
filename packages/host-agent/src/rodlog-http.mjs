import { normalizeWithRodlog } from "../../runner-core/src/rodlog.mjs";

const MAX_BODY = 256 * 1024;
const MAX_DIAGNOSTICS = 32;

let active = false;

export async function handleRodlogRequest(
  req,
  reply,
  normalize = normalizeWithRodlog,
) {
  if (active) {
    req.resume();
    return reply(429, {
      available: false,
      reason: "diagnostics_busy",
    });
  }

  active = true;

  try {
    const chunks = [];
    let bytes = 0;

    for await (const chunk of req) {
      bytes += chunk.length;

      if (bytes > MAX_BODY) {
        return reply(413, {
          available: false,
          reason: "input_limit",
        });
      }

      chunks.push(chunk);
    }

    let input;

    try {
      input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return reply(400, {
        available: false,
        reason: "invalid_json",
      });
    }

    if (
      !input ||
      typeof input.text !== "string" ||
      Object.keys(input).some((key) => key !== "text")
    ) {
      return reply(400, {
        available: false,
        reason: "invalid_input",
      });
    }

    const result = await normalize(input.text);

    if (!result.available) {
      return reply(200, {
        available: false,
        reason: result.reason,
      });
    }

    const text = (value, limit = 1200) =>
      typeof value === "string" ? value.slice(0, limit) : null;

    const position = (value) =>
      Number.isSafeInteger(value) && value > 0 ? value : null;

    const diagnostics = result.diagnostics
      .slice(0, MAX_DIAGNOSTICS)
      .map((event) => ({
        source: "rodlog",
        tool: text(event.tool, 64),
        severity: text(event.severity, 32),
        code: text(event.diagnostic.code, 64),
        message: text(event.diagnostic.message),
        file: text(event.diagnostic.file, 512),
        line: position(event.diagnostic.line),
        column: position(event.diagnostic.column),
      }));

    return reply(200, {
      available: true,
      source: "rodlog",
      diagnostics,
      eventCount: result.events.length,
      malformed: result.malformed,
      truncated:
        result.truncated || result.diagnostics.length > MAX_DIAGNOSTICS,
    });
  } catch {
    return reply(200, {
      available: false,
      reason: "normalization_failed",
    });
  } finally {
    active = false;
  }
}
