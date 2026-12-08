export type CommitOperation = {
  digest: string;
  state: string;
  commit_sha: string | null;
};

/** Adapters must implement atomic claim and conditional record operations. */
export interface CommitJournalStore {
  claim(
    key: string,
    digest: string,
  ): Promise<{ acquired: boolean; row: CommitOperation }>;
  record(
    key: string,
    digest: string,
    sha: string,
    state: "prepared" | "published",
  ): Promise<void>;
}
