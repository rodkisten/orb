import { captureOperations } from './session-mosaico-capture-operations.mjs';
import { normalizeContract } from './contract-registry.mjs';

// Unknown dynamic keys are deliberately excluded from durable storage.
const variableKeys = new Set([
  'count',
  'cursor',
  'userId',
  'tweetId',
  'listId',
  'rest_id',
  'includePromotedContent',
  'withCommunity',
  'withVoice',
  'withV2Timeline',
  'withBirdwatchNotes',
  'withQuickPromoteEligibilityTweetFields',
  'rawQuery',
  'querySource',
  'product',
  'focalTweetId',
  'screen_name',
]);

const featureKeys = new Set([
  'responsive_web_graphql_exclude_directive_enabled',
  'responsive_web_graphql_timeline_navigation_enabled',
  'responsive_web_edit_tweet_api_enabled',
  'responsive_web_enhance_cards_enabled',
  'view_counts_everywhere_api_enabled',
  'longform_notetweets_consumption_enabled',
  'longform_notetweets_rich_text_read_enabled',
  'tweet_awards_web_tipping_enabled',
  'creator_subscriptions_tweet_preview_api_enabled',
]);

const fieldToggleKeys = new Set([
  'withArticleRichContentState',
  'withArticlePlainText',
  'withAuxiliaryUserLabels',
  'withDisallowedReplyControls',
]);

const operations = new Set([
  ...Object.values(captureOperations),
  'earlyActiveUserRequestQuery',
  'fetchNotificationBadgeCountsQuery',
  'grokTabEducationQuery',
  'videoPreferencesQuery',
  'HomeTimeline',
  'HomeLatestTimeline',
  'UserTweets',
  'UserTweetsAndReplies',
  'UserMedia',
  'UserByScreenName',
  'UserByRestId',
  'TweetDetail',
  'SearchTimeline',
  'ListMembers',
  'ListsManagementPageTimeline',
]);

export function sanitizePersistentContract(input) {
  const contract = normalizeContract(input);

  if (!contract || !operations.has(contract.operation)) {
    return null;
  }

  if (!/^[A-Za-z0-9_-]{1,64}$/.test(contract.queryId)) {
    return null;
  }

  return {
    ...contract,
    variables: contract.variables.filter((key) => variableKeys.has(key)),
    features: contract.features.filter((key) => featureKeys.has(key)),
    ...(contract.fieldToggles
      ? { fieldToggles: contract.fieldToggles.filter((key) => fieldToggleKeys.has(key)) }
      : {}),
  };
}
