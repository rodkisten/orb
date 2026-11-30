export type Draft = { base: string; text: string; staged: boolean };
export async function prepareCommit(
  repo: string,
  branch: string,
  entries: [string, Draft][],
  message: string,
  signal?: AbortSignal,
) {
  if (
    !/^[\w.-]+\/[\w.-]+$/.test(repo) ||
    !branch ||
    !message.trim() ||
    !entries.length ||
    entries.length > 50
  )
    throw Error("Invalid commit selection");
  const root = "/v1/github/" + repo;
  const request = async (resource: string, params: URLSearchParams) => {
    const response = await fetch(root + "/" + resource + "?" + params, {
      signal,
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
    });
    if (!response.ok) throw Error("GitHub read HTTP " + response.status);
    return response.json();
  };
  let head = "";
  for (let page = 1; page <= 20; page++) {
    const result = await request(
      "branches",
      new URLSearchParams({ page: String(page), limit: "100" }),
    );
    const match = result.data?.find((b: { name: string }) => b.name === branch);
    if (match) {
      head = match.commit?.sha;
      break;
    }
    if (!result.hasNext) break;
  }
  if (!/^[a-f0-9]{40}$/.test(head))
    throw Error("Select an existing remote branch");
  const files = [];
  for (const [path, draft] of entries) {
    if (new TextEncoder().encode(draft.text).length > 262144)
      throw Error("File exceeds commit limit: " + path);
    const { data } = await request(
      "files",
      new URLSearchParams({ path, ref: head }),
    );
    if (
      data?.type !== "file" ||
      data.encoding !== "base64" ||
      typeof data.content !== "string"
    )
      throw Error("Cannot verify base: " + path);
    const current = new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(atob(data.content.replace(/\s/g, "")), (c) =>
        c.charCodeAt(0),
      ),
    );
    if (current !== draft.base) throw Error("Remote conflict: " + path);
    files.push({ path, content: draft.text });
  }
  return {
    repository: repo,
    branch,
    expectedHeadSha: head,
    message: message.trim(),
    files,
    allowSafeRebase: false,
    dryRun: true,
  };
}
