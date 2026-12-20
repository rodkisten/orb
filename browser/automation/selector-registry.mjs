export const SELECTOR_VERSION = 1;

// Fixed vocabulary. No dynamic selectors or page text.
export const selectors = Object.freeze({
  reactRoot: "#react-root",
  main: 'main, [role="main"]',
  article: 'article, [role="article"]',
  navigation: 'nav, [role="navigation"]',
  region: '[role="region"]',

  primaryColumn: '[data-testid="primaryColumn"]',
  tweet: '[data-testid="tweet"]',
  timelineCell: '[data-testid="cellInnerDiv"]',

  statusLinks: 'article a[href*="/status/"]',
  articleGroups: 'article [role="group"]',
  timeElements: "article time",

  home: 'nav a[href="/home"]',
  notifications: 'nav a[href="/notifications"]',
  messages: 'nav a[href="/messages"]',
  bookmarks: 'nav a[href="/i/bookmarks"]',
  lists: 'nav a[href="/i/lists"]',
  compose: 'a[href="/compose/post"]',

  accountSwitcher: '[data-testid="SideNav_AccountSwitcher_Button"]',

  profile: '[data-testid="AppTabBar_Profile_Link"]',

  directMessage: '[data-testid="AppTabBar_DirectMessage_Link"]',

  composer: '[data-testid="tweetTextarea_0"]',
  reply: '[data-testid="reply"]',
  repost: '[data-testid="retweet"]',
  like: '[data-testid="like"]',

  login:
    '[data-testid="loginButton"], a[href="/login"], a[href^="/i/flow/login"]',

  password: 'input[type="password"]',
  username: 'input[autocomplete="username"]',

  retry: '[data-testid="retry"], [data-testid="errorDetail"]',

  loading: '[role="progressbar"]',
  x3Root: "#x3-root",
});
