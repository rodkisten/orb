import { normalizeContract } from './contract-registry.mjs';

export const captureOperations = Object.freeze({
  likes: 'likesQuery',
  bookmarks: 'BookmarkTimeline',
  list: 'ListTimeline',
});

export function captureKind(sourceId) {
  if (sourceId === 'likes' || sourceId === 'bookmarks') return sourceId;
  if (/^list:\d{1,30}$/.test(sourceId ?? '')) return 'list';
  return null;
}

export async function resolveCaptureContract(registry, sourceId, now = Date.now()) {
  const kind = captureKind(sourceId);
  if (!kind) throw new Error('INVALID_REQUEST');

  const operation = captureOperations[kind];
  const entries = [];
  for (let index = 0; index < 100; index++) {
    const page = await registry.page(index);
    if (!page || !Array.isArray(page.entries)) throw new Error('CONTRACT_UNAVAILABLE');

    entries.push(...page.entries.filter((entry) => entry.key === 'GET:' + operation));
    if ((index + 1) * page.pageSize >= page.total) break;
  }

  const latest = entries.sort((a, b) => b.lastSeen - a.lastSeen)[0];
  if (!latest || !Number.isFinite(latest.lastSeen) || latest.lastSeen < now - 86400000)
    throw new Error('CONTRACT_UNAVAILABLE');

  const contract = normalizeContract(latest.contract);
  if (
    !contract ||
    contract.method !== 'GET' ||
    contract.operation !== operation ||
    !contract.variables.includes('count') ||
    (kind === 'likes' && !contract.variables.includes('userId')) ||
    (kind === 'list' && !contract.variables.includes('listId'))
  )
    throw new Error('CONTRACT_DRIFT');

  return contract;
}

