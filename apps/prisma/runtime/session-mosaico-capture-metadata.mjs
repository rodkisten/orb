// Shared browser-serializable metadata helpers.

function parseCount(value) {
  if (typeof value !== 'string') return null;

  const text = value.trim();

  if (!/^(?:\d+|\d{1,3}(?:[., ]\d{3})+)$/.test(text)) {
    return null;
  }

  const count = Number(text.replace(/[., ]/g, ''));

  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

function collectMetric(select, attr, selector, labelPattern) {
  const values = new Set();

  for (const node of select(selector)) {
    const explicit = parseCount(attr(node, 'data-count'));

    if (explicit !== null) {
      values.add(explicit);
    }

    const label = attr(node, 'aria-label') ?? '';

    const match = label.match(labelPattern);

    if (match) {
      const count = parseCount(match[1]);

      if (count !== null) {
        values.add(count);
      }
    }

    const visible = parseCount(node.textContent);

    if (visible !== null) {
      values.add(visible);
    }
  }

  return values.size === 1 ? values.values().next().value : null;
}

function collectEngagement(select, attr) {
  const likes = collectMetric(
    select,
    attr,
    [
      '[data-testid="like"]',
      '[data-testid="unlike"]',
      '[data-engagement-action="like"] button',
    ].join(', '),
    /^([\d., ]+)\s+(?:likes?|curtidas?|me gusta)(?:[.,]|$)/i,
  );

  const retweets = collectMetric(
    select,
    attr,
    [
      '[data-testid="retweet"]',
      '[data-testid="unretweet"]',
      '[data-engagement-action="retweet"] button',
    ].join(', '),
    /^([\d., ]+)\s+(?:reposts?|retweets?|republicações)(?:[.,]|$)/i,
  );
  return { likes, retweets };
}

function collectSocialMetadata(article, owns, quoteSelector, select) {
  const repostPattern = /\b(?:reposted|retweeted|republicou|retuitou|repostou)\b/i;

  const socialContexts = select('[data-testid="socialContext"]');

  const retweet = socialContexts.some((node) => repostPattern.test(node.textContent ?? ''))
    ? true
    : null;

  const replyPattern = /^(?:replying to|respondendo a|en respuesta a)\b/i;

  const replyContexts = select('[data-testid="replyContext"]');

  const reply = replyContexts.some((node) => replyPattern.test((node.textContent ?? '').trim()))
    ? true
    : null;

  // The quote frame itself is intentionally outside
  // normal ownership. Verify its containing element.
  const quote = [...article.querySelectorAll(quoteSelector)].some(
    (node) => node.parentElement && owns(node.parentElement),
  )
    ? true
    : null;
  return { retweet, reply, quote };
}

export function collectPostMetadata(article, owns, quoteSelector) {
  const select = (selector) => [...article.querySelectorAll(selector)].filter(owns);

  const attr = (node, name) => node.getAttribute?.(name) ?? null;

  return {
    ...collectSocialMetadata(article, owns, quoteSelector, select),
    ...collectEngagement(select, attr),
  };
}

export function metadataDependencies() {
  return [parseCount, collectMetric, collectEngagement, collectSocialMetadata, collectPostMetadata];
}
