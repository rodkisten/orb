import type { FileIntelligenceDependencies } from '../core/file-intelligence/service';
export function createLocalIndex(options: {
  allowedRepositories: string[];
  token: () => Promise<string>;
}): FileIntelligenceDependencies['index'];
