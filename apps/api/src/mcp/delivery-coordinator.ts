import { isDeliveryTerminal } from "./delivery-state";
import { DeliveryJournal, type DeliveryRecord } from "./delivery-journal";
import {
  worktreeCommitSchema,
  type WorktreeCommitInput,
} from "./worktree-publication";

export async function deliveryDigest(input: WorktreeCommitInput) {
  const payload = JSON.stringify([
    "orb-delivery-v1",
    input.repository.toLowerCase(),
    input.id,
    input.fingerprint,
    input.message,
    input.operationId,
    Boolean(input.allowDefaultBranch),
  ]);

  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(payload),
  );

  return Array.from(new Uint8Array(hash))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function classifyPublication(response: unknown, operationId: string) {
  if (!response || typeof response !== "object") {
    return { state: "unconfirmed" } as const;
  }

  const result = response as {
    isError?: boolean;
    content?: Array<{ type?: string; text?: string }>;
  };

  if (
    !Array.isArray(result.content) ||
    result.content.length !== 1 ||
    result.content[0]?.type !== "text" ||
    typeof result.content[0].text !== "string" ||
    result.content[0].text.length > 1048576
  ) {
    return { state: "unconfirmed" } as const;
  }

  let value: Record<string, unknown>;

  try {
    const parsed = JSON.parse(result.content[0].text);

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { state: "unconfirmed" } as const;
    }

    value = parsed;
  } catch {
    return { state: "unconfirmed" } as const;
  }

  if (
    result.isError !== true &&
    !Object.hasOwn(value, "error") &&
    !Object.hasOwn(value, "code") &&
    !Object.hasOwn(value, "resumePrepared") &&
    value.operationId === operationId &&
    typeof value.sha === "string" &&
    /^[a-f0-9]{40}$/.test(value.sha)
  ) {
    return {
      state: "published",
      sha: value.sha,
    } as const;
  }

  if (
    value.operationId === operationId &&
    ["ORB_QUALITY_GATE_FORMAT_FAILED", "ORB_QUALITY_GATE_FAILED"].includes(
      String(value.code),
    )
  ) {
    return {
      state: "failed",
      code: String(value.code),
    } as const;
  }

  if (
    result.isError !== true &&
    !Object.hasOwn(value, "error") &&
    value.operationId === operationId &&
    value.resumePrepared === true &&
    [
      "ORB_QUALITY_GATE_FORMAT_PENDING",
      "ORB_QUALITY_GATE_FORMAT_APPLIED",
      "ORB_QUALITY_GATE_PENDING",
    ].includes(String(value.code))
  ) {
    return {
      state: "pending",
      code: String(value.code),
    } as const;
  }

  return { state: "unconfirmed" } as const;
}

type PublicationHandler = (input: WorktreeCommitInput) => Promise<unknown>;

export class DeliveryCoordinator {
  constructor(
    private readonly journal: DeliveryJournal,
    private readonly publish: PublicationHandler,
  ) {}

  async advance(input: unknown) {
    const body = worktreeCommitSchema.parse(input);
    const digest = await deliveryDigest(body);

    const claim = await this.journal.claim(
      body.operationId,
      body.repository,
      digest,
    );

    let row: DeliveryRecord = claim.row;

    if (row.state === "queued") {
      try {
        const next = await this.journal.transition(row, "publishing");

        if (!next) {
          throw new Error("DELIVERY_JOURNAL_UNAVAILABLE");
        }

        row = next;
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === "DELIVERY_CONCURRENT_UPDATE"
        ) {
          return {
            delivery: await this.journal.get(row.id, row.repository),
            outcome: "concurrent_update",
            resumeRequired: true,
          };
        }

        throw error;
      }
    }

    if (row.state !== "publishing") {
      return {
        delivery: row,
        outcome: "already_advanced",
        resumeRequired: !isDeliveryTerminal(row.state),
      };
    }

    const lease = await this.journal.acquireLease(row);

    if (!lease) {
      return {
        delivery: await this.journal.get(row.id, row.repository),
        outcome: "publication_busy",
        resumeRequired: true,
      };
    }

    try {
      let outcome: ReturnType<typeof classifyPublication>;

      try {
        outcome = classifyPublication(
          await this.publish(body),
          body.operationId,
        );
      } catch {
        outcome = { state: "unconfirmed" };
      }

      try {
        if (outcome.state === "published") {
          const next = await this.journal.transition(
            row,
            "published",
            outcome.sha,
            lease.token,
          );

          if (!next) {
            throw new Error("DELIVERY_JOURNAL_UNAVAILABLE");
          }

          row = next;
        }

        if (outcome.state === "failed") {
          const next = await this.journal.transition(
            row,
            "failed",
            undefined,
            lease.token,
          );

          if (!next) {
            throw new Error("DELIVERY_JOURNAL_UNAVAILABLE");
          }

          row = next;
        }
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === "DELIVERY_CONCURRENT_UPDATE"
        ) {
          return {
            delivery: await this.journal.get(row.id, row.repository),
            outcome: "concurrent_update",
            resumeRequired: true,
          };
        }

        throw error;
      }

      return {
        delivery: row,
        outcome,
        resumeRequired: !isDeliveryTerminal(row.state),
      };
    } finally {
      await this.journal.releaseLease(row, lease.token);
    }
  }
}
