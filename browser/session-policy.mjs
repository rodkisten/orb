// Keep the existing interactive Chrome profile outside automated sessions.
export const manualProfile = "/data/profiles/default";
export function automationProfile(sessionId) {
  if (
    typeof sessionId !== "string" ||
    !/^[a-z0-9][a-z0-9-]{0,63}$/.test(sessionId)
  ) {
    throw new Error("Invalid browser session ID");
  }
  return "/data/profiles/automation/" + sessionId;
}
export function automationUrl(input) {
  const url = new URL(input);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new Error("Unsupported browser URL");
  }
  return url.href;
}
