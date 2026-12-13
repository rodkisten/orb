// Metadata-only contracts; never export headers, cookies, or payload values.
export function requestContract(url, method = 'GET', postData) {
  const target = new URL(url);
  if (!['https:', 'http:'].includes(target.protocol)) return null;
  const match = target.pathname.match(/\/graphql\/([\w-]+)\/([\w]+)\/?$/);
  if (!match) return null;
  let body = {};
  try { if (postData && postData.length < 262144) body = JSON.parse(postData) || {}; } catch {}
  const keys = (name) => {
    try {
      const value = body[name] ?? JSON.parse(target.searchParams.get(name) || '{}');
      return Object.keys(value || {})
        .filter((key) => /^[\w.-]{1,100}$/.test(key))
        .slice(0, 150);
    } catch {
      return [];
    }
  };
  return {
    operation: match[2],
    queryId: match[1],
    endpoint: target.origin + target.pathname,
    method,
    variables: keys('variables'),
    features: keys('features'),
  };
}

export function observeNetwork(session, { maxEntries = 500 } = {}) {
  const entries = new Map();
  const onRequest = ({ requestId, request }) => {
    try {
      const contract = requestContract(request.url, request.method, request.postData);
      if (!contract) return;
      entries.set(requestId, contract);
      if (entries.size > maxEntries) entries.delete(entries.keys().next().value);
    } catch {
      // Invalid or unsupported URLs are not diagnostic records.
    }
  };
  const onResponse = ({ requestId, response }) => {
    const entry = entries.get(requestId);
    if (entry) entry.status = response.status;
  };
  const onFailure = ({ requestId }) => {
    const entry = entries.get(requestId);
    if (entry) entry.failed = true;
  };
  session.on('Network.requestWillBeSent', onRequest);
  session.on('Network.responseReceived', onResponse);
  session.on('Network.loadingFailed', onFailure);
  return {
    snapshot: () => structuredClone([...entries.values()]),
    close: () => {
      session.off('Network.requestWillBeSent', onRequest);
      session.off('Network.responseReceived', onResponse);
      session.off('Network.loadingFailed', onFailure);
      entries.clear();
    },
  };
}
