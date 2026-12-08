import {
  requestService,
  type ServiceCredentials,
} from "../../../../core/transport/service-http";
import { redactDiagnostic } from "./redaction";
import { failureEvidence } from "./failure-evidence";

const MAX_TEXT = 32768;
const MAX_RESPONSE = 131072;

export async function diagnoseJobText(
  credentials: ServiceCredentials,
  text: string,
  knownSecrets: string[],
) {
  const safe = redactDiagnostic(text, knownSecrets);
  const evidence = failureEvidence(safe);

  const fallback = (reason: string) => ({
    source: "failureEvidence" as const,
    rodlogAvailable: false,
    reason,
    diagnostics: evidence,
  });

  if (!credentials.url || !credentials.token)
    return fallback("host_unconfigured");

  try {
    const response = await requestService(
      credentials,
      "/diagnostics/normalize",
      { text: safe.slice(0, MAX_TEXT) },
      8000,
    );

    if (!response?.ok)
      return fallback("normalizer_http_" + (response?.status ?? 0));

    const reader = response.body?.getReader();

    if (!reader) return fallback("invalid_response");

    const decoder = new TextDecoder();
    let bytes = 0;
    let output = "";

    try {
      while (true) {
        const { done, value } = await reader.read();

        if (done) break;

        bytes += value.byteLength;

        if (bytes > MAX_RESPONSE) {
          await reader.cancel();
          return fallback("response_limit");
        }

        output += decoder.decode(value, {
          stream: true,
        });
      }

      output += decoder.decode();
    } finally {
      reader.releaseLock();
    }

    const result = JSON.parse(output);

    if (result?.available !== true || !Array.isArray(result.diagnostics))
      return fallback("rodlog_unavailable");

    const clean = (value: unknown, limit: number) =>
      typeof value === "string"
        ? redactDiagnostic(value, knownSecrets).slice(0, limit)
        : null;

    const position = (value: unknown) =>
      typeof value === "number" && Number.isSafeInteger(value) && value > 0
        ? value
        : null;

    const diagnostics = result.diagnostics
      .slice(0, 32)
      .filter(
        (item: unknown) =>
          item !== null && typeof item === "object" && !Array.isArray(item),
      )
      .map((item: Record<string, unknown>) => ({
        source: "rodlog" as const,
        tool: clean(item.tool, 64),
        severity: clean(item.severity, 32),
        code: clean(item.code, 64),
        message: clean(item.message, 1200),
        file: clean(item.file, 512),
        line: position(item.line),
        column: position(item.column),
      }));

    return {
      source: "rodlog" as const,
      rodlogAvailable: true,
      diagnostics,
      fallbackEvidence: evidence,
      truncated: safe.length > MAX_TEXT || result.truncated === true,
    };
  } catch {
    return fallback("normalizer_unavailable");
  }
}
