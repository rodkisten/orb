/**
 * Orb Efficiency Engine - Workspace Indexer Module
 * Indexes workspace state for fast lookups
 */

export interface WorkspaceIndex {
  workspaceId: string;
  projectRoot: string;
  files: Map<string, { path: string; size: number; hash: string }>;
  directories: Set<string>;
  gitStatus: Map<string, string>;
  lastUpdated: number;
}

/**
 * Indexer for workspace state
 */
export class WorkspaceIndexer {
  private indices: Map<string, WorkspaceIndex> = new Map();

  /**
   * Create or update workspace index
   */
  createIndex(workspaceId: string, projectRoot: string): WorkspaceIndex {
    const index: WorkspaceIndex = {
      workspaceId,
      projectRoot,
      files: new Map(),
      directories: new Set(),
      gitStatus: new Map(),
      lastUpdated: Date.now(),
    };

    this.indices.set(workspaceId, index);
    return index;
  }

  /**
   * Get workspace index
   */
  getIndex(workspaceId: string): WorkspaceIndex | undefined {
    return this.indices.get(workspaceId);
  }

  /**
   * Add file to index
   */
  addFile(workspaceId: string, path: string, size: number, hash: string): void {
    const index = this.indices.get(workspaceId);
    if (!index) return;

    index.files.set(path, { path, size, hash });
    const dir = path.substring(0, path.lastIndexOf("/"));
    if (dir) {
      index.directories.add(dir);
    }
  }

  /**
   * Remove file from index
   */
  removeFile(workspaceId: string, path: string): void {
    const index = this.indices.get(workspaceId);
    if (!index) return;

    index.files.delete(path);
  }

  /**
   * Update git status
   */
  updateGitStatus(workspaceId: string, path: string, status: string): void {
    const index = this.indices.get(workspaceId);
    if (!index) return;

    index.gitStatus.set(path, status);
  }

  /**
   * Query index
   */
  query(
    workspaceId: string,
    pattern: string,
  ): Array<{ path: string; size: number; hash: string }> {
    const index = this.indices.get(workspaceId);
    if (!index) return [];

    const regex = new RegExp(pattern);
    const results: Array<{ path: string; size: number; hash: string }> = [];

    for (const file of index.files.values()) {
      if (regex.test(file.path)) {
        results.push(file);
      }
    }

    return results;
  }

  /**
   * Clear index
   */
  clear(workspaceId: string): void {
    this.indices.delete(workspaceId);
  }
}

/**
 * Create workspace index factory
 */
export function createWorkspaceIndex(): WorkspaceIndexer {
  return new WorkspaceIndexer();
}
