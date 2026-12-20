import {
  gateOutputSchema,
  publishOutputSchema,
  deployOutputSchema,
} from "./contracts.ts";

// Step-boundary validators. Re-exported under explicit names and tightened with
// cross-step invariants so a malformed or mismatched step result fails closed
// instead of flowing into publication.

export const GateOutputSchema = gateOutputSchema;
export const PublishOutputSchema = publishOutputSchema;
export const DeployOutputSchema = deployOutputSchema;

// The published SHA must equal the gate-validated candidate SHA. A mismatch
// means the pipeline tried to publish something it did not validate.
export function assertPublishedMatchesGate(
  gateSha: string,
  publishedSha: string,
): void {
  if (gateSha !== publishedSha)
    throw Object.assign(new Error("PUBLISH_CANDIDATE_MISMATCH"), {
      code: "PUBLISH_CANDIDATE_MISMATCH",
    });
}
