export function isHealthyHost(info) {
  return (
    typeof info?.user === "string" &&
    typeof info?.root === "string" &&
    /^v\d+\.\d+\.\d+$/.test(info?.nodeVersion ?? "") &&
    /^[a-f0-9]{40}$/.test(info?.runtimeSha ?? "") &&
    Array.isArray(info?.pathEntries)
  );
}
