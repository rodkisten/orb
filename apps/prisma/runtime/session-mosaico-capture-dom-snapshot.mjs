import { collectPostMetadata, metadataDependencies } from './session-mosaico-capture-metadata.mjs';

// Evaluated in the browser with canonicalPostIdentity injected.
// Returns identities and conservative semantic evidence.

function collectArticleCandidates(article, selectors, own, identify) {
  const candidates = new Map();

  for (const time of article.querySelectorAll(selectors.time)) {
    if (!own(time)) continue;

    const anchor = time.closest('a[href]');

    if (!own(anchor)) continue;

    const identity = identify(anchor.href, location.origin);

    if (identity) {
      candidates.set(identity.id, identity);
    }
  }

  if (!candidates.size) {
    for (const anchor of article.querySelectorAll(selectors.permalink)) {
      if (!own(anchor)) continue;

      const identity = identify(anchor.href, location.origin);

      if (identity) {
        candidates.set(identity.id, identity);
      }
    }
  }

  return candidates;
}

function createMediaOwnership({ article, selectors, own, identify, identity }) {
  const identityCache = new Map();

  const localIdentities = (owner) => {
    if (identityCache.has(owner)) {
      return identityCache.get(owner);
    }

    const ids = new Set();

    for (const anchor of owner.querySelectorAll(selectors.permalink)) {
      if (anchor.closest(selectors.extension)) continue;
      if (anchor.closest(selectors.quote)) continue;

      if (anchor.closest(selectors.article) !== owner) {
        continue;
      }

      const candidate = identify(anchor.href, location.origin);

      if (candidate) {
        ids.add(candidate.id);
      }
    }

    identityCache.set(owner, ids);

    return ids;
  };

  const ownsMedia = (node) => {
    if (own(node)) return true;

    if (!node || node.closest(selectors.extension) || node.closest(selectors.quote)) {
      return false;
    }

    let owner = node.closest(selectors.article);

    if (!owner || owner === article) {
      return false;
    }

    while (owner && owner !== article) {
      const ids = localIdentities(owner);

      if (ids.size !== 1 || !ids.has(identity.id)) {
        return false;
      }

      owner = owner.parentElement?.closest(selectors.article);
    }

    return owner === article;
  };

  return ownsMedia;
}

function collectArticleSnapshot(article, selectors, identify) {
  if (article.closest(selectors.extension)) {
    return { status: 'ignored' };
  }

  if (article.closest(selectors.quote)) {
    return { status: 'ignored' };
  }

  if (article.parentElement?.closest(selectors.article)) {
    return { status: 'ignored' };
  }

  const own = (node) =>
    Boolean(
      node &&
      !node.closest(selectors.extension) &&
      !node.closest(selectors.quote) &&
      node.closest(selectors.article) === article,
    );

  const candidates = collectArticleCandidates(article, selectors, own, identify);

  if (candidates.size !== 1) {
    return {
      status: candidates.size > 1 ? 'ambiguous' : 'missingIdentity',
    };
  }

  const identity = candidates.values().next().value;

  // Nested article wrappers can represent the same post.
  // Require explicit identity at every nested boundary.
  const ownsMedia = createMediaOwnership({
    article,
    selectors,
    own,
    identify,
    identity,
  });

  const video = [...article.querySelectorAll(selectors.video)].some(ownsMedia);

  const photo = [...article.querySelectorAll(selectors.photo)].some(ownsMedia);

  const metadata = collectPostMetadata(article, ownsMedia, selectors.quote);

  return {
    status: 'matched',
    row: {
      ...identity,
      video: video ? true : null,
      photo: photo ? true : null,
      ...metadata,
    },
  };
}

export function collectDomSnapshot(identify, root = document, vocabulary) {
  const selectors = vocabulary ?? {
    article: 'article, [role="article"], [data-testid="tweet"]',
    main: '[data-testid="primaryColumn"], main, [role="main"]',
    quote: '[data-slot="embedded-tweet-frame"], [data-testid="quoteTweet"]',
    permalink: 'a[href*="/status/"]',
    time: 'time',
    video: 'video, [data-testid="videoPlayer"]',
    photo: '[data-testid="tweetPhoto"], img[src*="pbs.twimg.com/media/"]',
    extension: '#x3-root',
  };

  const scope =
    root.querySelector('[data-testid="primaryColumn"]') ??
    root.querySelector(selectors.main) ??
    root;

  const articles = scope.querySelectorAll(selectors.article);

  const rows = [];

  let ambiguous = 0;
  let missingIdentity = 0;

  for (const article of [...articles].slice(0, 200)) {
    const result = collectArticleSnapshot(article, selectors, identify);

    switch (result.status) {
      case 'matched':
        rows.push(result.row);
        break;
      case 'ambiguous':
        ambiguous++;
        break;
      case 'missingIdentity':
        missingIdentity++;
        break;
      default:
        break;
    }
  }

  return {
    articles: articles.length,
    ambiguous,
    missingIdentity,
    rows,
  };
}

export function serializeDomSnapshot() {
  const dependencies = [
    ...metadataDependencies(),
    collectArticleCandidates,
    createMediaOwnership,
    collectArticleSnapshot,
  ];

  const declarations = dependencies.map((dependency) => dependency.toString()).join('\n');

  return `(() => {
    ${declarations}
    return (${collectDomSnapshot.toString()});
  })()`;
}
