import { failureEvidence } from "./failure-evidence";
import { githubFetch } from "./github-client";
import { redactDiagnostic } from "./redaction";
import { githubToken } from "../github-auth";
import { githubHeaders, githubRepositoryUrl } from "./github-client";
import { reply, type McpEnv } from "./shared";

export async function readJobLogs(
  env: McpEnv,
  repo: string,
  jobId: number,
  maxBytes: number,
  stepNumber?: number,
  deadline?: AbortSignal,
  tail = false,
) {
  const allowed = (env.ORB_CI_REPOSITORIES ?? "")
    .split(",")
    .map((v) => v.trim().toLowerCase());
  if (!allowed.includes(repo.toLowerCase()))
    return reply({ error: "Repository unavailable" }, true);
  try {
    const token = await githubToken(env);
    const signal = deadline ?? AbortSignal.timeout(20000);
    const endpoint =
      githubRepositoryUrl(repo) +
      "/actions/jobs/" +
      jobId +
      (stepNumber ? "/steps/" + stepNumber : "") +
      "/logs";
    const response = await githubFetch(endpoint, {
      headers: githubHeaders(token, "2026-03-10", false),
      redirect: "manual",
      signal,
    });
    if (response.status !== 302)
      return reply(
        { error: "Job logs unavailable", status: response.status },
        true,
      );
    const location = response.headers.get("location");
    if (!location)
      return reply({ error: "Missing log download location" }, true);
    const url = new URL(location);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      !/^(?:[a-z0-9-]+\.)*(?:blob\.core\.windows\.net|actions\.githubusercontent\.com)$/i.test(
        url.hostname,
      )
    )
      return reply({ error: "Unrecognized log storage host" }, true);
    // The signed URL is used once, without GitHub credentials, and is never returned.
    const download = await fetch(url.toString(), {
      redirect: "manual",
      signal,
    });
    if (!download.ok || !download.body)
      return reply(
        { error: "Log download failed", status: download.status },
        true,
      );
    const reader = download.body.getReader();
    const decoder = new TextDecoder();
    let logs = "",
      bytes = 0,
      truncated = false;
    let scanned = 0;
    let scanLimitReached = false;
    let carry = "";
    const evidence = new Map<
      string,
      ReturnType<typeof failureEvidence>[number]
    >();
    function collect(text: string) {
      for (const item of failureEvidence(redactDiagnostic(text, [token]))) {
        if (evidence.size < 32 || evidence.has(item.message))
          evidence.set(item.message, item);
      }
    }
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        if (tail) {
          const remaining = 8 * 1024 * 1024 - scanned;
          const part = chunk.value.subarray(0, remaining);
          scanned += part.byteLength;
          const decoded = decoder.decode(part, { stream: true });
          const window = carry + decoded;
          const boundary = window.lastIndexOf("\n");
          if (boundary >= 0) {
            collect(window.slice(0, boundary));
            carry = window.slice(Math.max(0, boundary - 2048));
          } else {
            carry = window.slice(-8192);
          }
          logs += decoded;
          if (logs.length > maxBytes) {
            logs = logs.slice(-maxBytes);
            truncated = true;
          }
          bytes = Math.min(scanned, maxBytes);
          if (scanned >= 8 * 1024 * 1024) {
            truncated = true;
            scanLimitReached = true;
            break;
          }
          continue;
        }
        const take = Math.min(chunk.value.byteLength, maxBytes - bytes);
        logs += decoder.decode(chunk.value.subarray(0, take), {
          stream: true,
        });
        bytes += take;
        if (take < chunk.value.byteLength || bytes === maxBytes) {
          truncated = true;
          break;
        }
      }
      logs += decoder.decode();
    } finally {
      await reader.cancel().catch(() => {});
    }
    logs = redactDiagnostic(logs, [token]);
    if (tail) collect(carry + "\n" + logs);
    return reply({
      jobId,
      stepNumber,
      bytes,
      truncated,
      logs,
      ...(tail
        ? {
            scannedBytes: scanned,
            scanLimitReached,
            evidence: [...evidence.values()]
              .sort((a, b) => Number(!a.code) - Number(!b.code))
              .slice(0, 8),
          }
        : {}),
    });
  } catch {
    return reply({ error: "Unable to retrieve job logs" }, true);
  }
}
