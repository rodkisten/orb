const home = 'https://x.com/home';

export function isCaptureOrigin(value) {
  try {
    const url = new URL(value);

    return url.origin === 'https://x.com' && !url.username && !url.password;
  } catch {
    return false;
  }
}

export async function bootstrapCaptureTarget({ page, tabId, fetchTargets, signal }) {
  signal?.throwIfAborted();

  const initial = await fetchTargets();

  const target = initial.find((item) => item.id === tabId && item.type === 'page');

  if (!target) {
    return null;
  }

  if (isCaptureOrigin(target.url)) {
    return target;
  }

  if (target.url !== 'about:blank') {
    return null;
  }

  if (typeof page?.goto !== 'function') {
    return null;
  }

  signal?.throwIfAborted();

  await page.goto(home, {
    waitUntil: 'domcontentloaded',
    timeout: 15000,
  });

  signal?.throwIfAborted();

  const refreshed = await fetchTargets();

  const current = refreshed.find((item) => item.id === tabId && item.type === 'page');

  if (!current || !isCaptureOrigin(current.url)) {
    return null;
  }

  const path = new URL(current.url).pathname;

  if (/^\/(?:login|i\/flow|account\/access)(?:\/|$)/.test(path)) {
    return null;
  }

  return current;
}
