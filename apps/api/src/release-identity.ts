export function releaseIdentity(value: unknown) {
  const releaseSha =
    typeof value === "string" && /^[a-f0-9]{40}$/.test(value) ? value : null;

  return {
    releaseSha,
    releaseConfirmed: releaseSha !== null,
  };
}
