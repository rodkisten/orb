export const CAPTURE_SELECTOR_VERSION = 1;

export const captureSelectors = Object.freeze({
  article: 'article, [role="article"], [data-testid="tweet"]',

  main: '[data-testid="primaryColumn"], main, [role="main"]',

  quote: '[data-slot="embedded-tweet-frame"], [data-testid="quoteTweet"]',

  permalink: 'a[href*="/status/"]',

  time: 'time',

  video: 'video, [data-testid="videoPlayer"]',

  photo: '[data-testid="tweetPhoto"], img[src*="pbs.twimg.com/media/"]',

  engagement: '[data-engagement-action]',

  timelineCell: 'li[data-index], [data-testid="cellInnerDiv"]',

  modern: '[data-engagement-action], [data-slot^="xds-"], header[data-page-header]',

  extension: '#x3-root',
});

// Serializable browser-side ownership predicate.
export function belongsToPost(node, post, selectors) {
  if (!node || !post) return false;

  if (node.closest(selectors.extension)) return false;

  if (node.closest(selectors.quote)) return false;

  return node.closest(selectors.article) === post;
}
