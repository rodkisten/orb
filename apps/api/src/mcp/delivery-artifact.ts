import {
  githubFetch,
  githubHeaders,
  githubRepositoryUrl,
} from "./github-client";

import {
  decodeProvenance,
  provenanceTargetSchema,
  selectProvenanceArtifact,
  verifyProvenanceArchive,
  MAX_PROVENANCE_ARCHIVE_BYTES,
  type ProvenanceTarget,
} from "./delivery-provenance";

import { extractProvenanceZip, readBoundedStream } from "./delivery-archive";

const MAX_INVENTORY_BYTES = 1024 * 1024;

export function artifactStorageUrl(value: string): URL {
  const url = new URL(value);

  const allowed =
    url.hostname === "artifactcache.actions.githubusercontent.com" ||
    /^[a-z0-9]+\.blob\.core\.windows\.net$/.test(url.hostname);

  if (
    !allowed ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.hash
  ) {
    throw new Error("ARTIFACT_REDIRECT_REJECTED");
  }

  return url;
}

export async function readDeploymentArtifact(
  input: ProvenanceTarget,
  token: string,
  apiFetch = githubFetch,
  storageFetch = fetch,
) {
  const target = provenanceTargetSchema.parse(input);

  const base = githubRepositoryUrl(target.repository);
  const name =
    `orb-deploy-provenance-${target.deploy.runId}` +
    `-${target.deploy.attempt}`;

  const signal = AbortSignal.timeout(12000);

  const headers = githubHeaders(token, "2022-11-28", false);

  try {
    const inventory = await apiFetch(
      `${base}/actions/runs/${target.deploy.runId}` +
        `/artifacts?per_page=100&name=${encodeURIComponent(name)}`,
      { headers, signal },
    );

    if (!inventory.ok) {
      throw new Error("ARTIFACT_INVENTORY_UNAVAILABLE");
    }

    const inventoryBytes = await readBoundedStream(
      inventory.body,
      MAX_INVENTORY_BYTES,
    );

    const payload = JSON.parse(
      new TextDecoder("utf-8", {
        fatal: true,
        ignoreBOM: false,
      }).decode(inventoryBytes),
    );

    const selected = selectProvenanceArtifact(target, name, payload);

    if (!selected.confirmed) return selected;

    const artifact = selected.artifact;

    const redirect = await apiFetch(
      `${base}/actions/artifacts/${artifact.id}/zip`,
      {
        headers,
        signal,
        redirect: "manual",
      },
    );

    const location = redirect.headers.get("location");

    if (redirect.status !== 302 || !location) {
      throw new Error("ARTIFACT_REDIRECT_MISSING");
    }

    const url = artifactStorageUrl(location);

    // Never forward GitHub authorization to artifact storage.
    const response = await storageFetch(url.toString(), {
      method: "GET",
      headers: { Accept: "application/zip" },
      redirect: "manual",
      signal,
    });

    if (!response.ok) {
      throw new Error("ARTIFACT_DOWNLOAD_FAILED");
    }

    const archive = await readBoundedStream(
      response.body,
      MAX_PROVENANCE_ARCHIVE_BYTES,
    );

    if (
      archive.length !== artifact.size ||
      !(await verifyProvenanceArchive(archive, artifact.digest))
    ) {
      return {
        confirmed: false,
        reason: "ARTIFACT_INTEGRITY_MISMATCH",
      } as const;
    }

    const decoded = await extractProvenanceZip(archive);
    const proof = decodeProvenance(target, decoded);

    if (!proof.confirmed) return proof;

    return {
      confirmed: true,
      evidence: proof.evidence,
      artifact,
    } as const;
  } catch {
    return {
      confirmed: false,
      reason: "ARTIFACT_READ_UNAVAILABLE",
    } as const;
  }
}
