import type { Env } from "./types";
import { json } from "./response";

type RecordValue = Record<string, unknown>;
type Media = {
  type: "photo" | "video" | "gif";
  url: string;
  poster?: string;
  width?: number;
  height?: number;
  alt?: string;
};
export type Tweet = {
  id: string;
  url: string;
  text: string;
  name: string;
  username: string;
  avatar: string;
  createdAt: string;
  media: Media[];
  quote?: Tweet;
  edited?: boolean;
};

const object = (value: unknown): RecordValue =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as RecordValue)
    : {};
const array = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];
const str = (value: unknown): string =>
  typeof value === "string" ? value : "";
const idPattern = /^\d{1,20}$/;
const usernamePattern = /^[A-Za-z0-9_]{1,15}$/;

export function tweetId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      ![
        "x.com",
        "twitter.com",
        "www.x.com",
        "www.twitter.com",
        "mobile.twitter.com",
      ].includes(url.hostname)
    )
      return null;
    return (
      /^\/(?:[A-Za-z0-9_]{1,15}\/status|i\/web\/status)\/(\d{1,20})(?:\/(?:photo|video)\/[1-4])?\/?$/.exec(
        url.pathname,
      )?.[1] ?? null
    );
  } catch {
    return null;
  }
}

function mediaUrl(value: unknown, video = false): string {
  try {
    const url = new URL(str(value));
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      url.hostname === (video ? "video.twimg.com" : "pbs.twimg.com")
      ? url.href
      : "";
  } catch {
    return "";
  }
}

function normalize(
  input: RecordValue,
  media: Media[],
  quote?: Tweet,
): Tweet | undefined {
  const { id, text, name, username, avatar, createdAt } = input;
  if (
    !idPattern.test(str(id)) ||
    !usernamePattern.test(str(username)) ||
    typeof text !== "string" ||
    text.length > 30000 ||
    !str(name) ||
    !mediaUrl(avatar) ||
    !Number.isFinite(Date.parse(str(createdAt)))
  )
    return undefined;
  return {
    id: str(id),
    url: "https://x.com/" + username + "/status/" + id,
    text,
    name: str(name).slice(0, 100),
    username: str(username),
    avatar: mediaUrl(avatar),
    createdAt: new Date(str(createdAt)).toISOString(),
    media: media.slice(0, 4),
    ...(quote ? { quote } : {}),
    ...(input.edited === true ? { edited: true } : {}),
  };
}

function dimensions(value: RecordValue) {
  const valid = (n: unknown) =>
    typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= 16384
      ? n
      : undefined;
  return { width: valid(value.width), height: valid(value.height) };
}

function fxVideo(data: RecordValue): string {
  const format = array(data.formats)
    .map(object)
    .filter(
      (item) =>
        item.container === "mp4" &&
        (!item.codec || item.codec === "h264") &&
        mediaUrl(item.url, true),
    )
    .sort((a, b) => Number(b.bitrate ?? 0) - Number(a.bitrate ?? 0))[0];
  const direct = mediaUrl(data.url, true);
  return (
    mediaUrl(format?.url, true) ||
    (direct && new URL(direct).pathname.endsWith(".mp4") ? direct : "")
  );
}

export function normalizeFx(value: unknown, depth = 0): Tweet | undefined {
  const post = object(value);
  const author = object(post.author);
  if (post.type === "tombstone" || author.protected === true) return undefined;
  const media = object(post.media);
  const items: Media[] = [];
  for (const item of array(media.photos)) {
    const data = object(item);
    const url = mediaUrl(data.url);
    if (url)
      items.push({
        type: "photo",
        url,
        ...dimensions(data),
        alt: str(data.altText).slice(0, 1000) || undefined,
      });
  }
  for (const item of array(media.videos)) {
    const data = object(item);
    const url = fxVideo(data);
    if (url)
      items.push({
        type:
          data.type === "gif" || data.type === "animated_gif" ? "gif" : "video",
        url,
        poster: mediaUrl(data.thumbnail_url) || undefined,
        ...dimensions(data),
      });
  }
  return normalize(
    {
      id: post.id,
      text: post.text,
      name: author.name,
      username: author.screen_name,
      avatar: author.avatar_url,
      createdAt: post.created_at,
    },
    items,
    depth === 0 ? normalizeFx(post.quote, 1) : undefined,
  );
}

export function normalizeX(value: unknown): Tweet | undefined {
  const payload = object(value);
  const includes = object(payload.includes);
  const posts = array(includes.tweets).map(object);
  const users = array(includes.users).map(object);
  const media = array(includes.media).map(object);
  function convert(post: RecordValue, depth: number): Tweet | undefined {
    const author = users.find((user) => user.id === post.author_id);
    if (!author || author.protected === true) return undefined;
    const items: Media[] = [];
    for (const key of array(object(post.attachments).media_keys)) {
      const attachment = media.find((item) => item.media_key === key);
      if (!attachment) continue;
      if (attachment.type === "photo") {
        const url = mediaUrl(attachment.url);
        if (url)
          items.push({
            type: "photo",
            url,
            ...dimensions(attachment),
            alt: str(attachment.alt_text).slice(0, 1000) || undefined,
          });
      } else {
        const variants = array(attachment.variants)
          .map(object)
          .filter((item) => item.content_type === "video/mp4")
          .sort((a, b) => Number(b.bit_rate ?? 0) - Number(a.bit_rate ?? 0));
        const url = mediaUrl(variants[0]?.url, true);
        if (url)
          items.push({
            type: attachment.type === "animated_gif" ? "gif" : "video",
            ...dimensions(attachment),
            url,
            poster: mediaUrl(attachment.preview_image_url) || undefined,
          });
      }
    }
    const reference = array(post.referenced_tweets)
      .map(object)
      .find((item) => item.type === "quoted");
    const quoted = posts.find((item) => item.id === reference?.id);
    return normalize(
      {
        id: post.id,
        text: object(post.note_tweet).text ?? post.text,
        name: author.name,
        username: author.username,
        avatar: author.profile_image_url,
        createdAt: post.created_at,
        edited: array(post.edit_history_tweet_ids).length > 1,
      },
      items,
      quoted && depth === 0 ? convert(quoted, 1) : undefined,
    );
  }
  return convert(object(payload.data), 0);
}

// Short-lived cache only; never persist deleted or protected posts indefinitely.
type Provider = "fx" | "vx" | "x";
const cache = new Map<
  string,
  { tweet: Tweet; expires: number; provider: Provider }
>();

export function normalizeVx(value: unknown): Tweet | undefined {
  const post = object(value);
  const items = array(post.media_extended)
    .map(object)
    .flatMap((item): Media[] => {
      const type =
        item.type === "image"
          ? "photo"
          : item.type === "gif"
            ? "gif"
            : item.type === "video"
              ? "video"
              : null;
      if (!type) return [];
      const url = mediaUrl(item.url, type !== "photo");
      if (!url) return [];
      return [
        {
          type,
          url,
          poster: mediaUrl(item.thumbnail_url) || undefined,
          ...dimensions(object(item.size)),
        },
      ];
    });
  return normalize(
    {
      id: post.tweetID,
      text: post.text,
      name: post.user_name,
      username: post.user_screen_name,
      avatar: post.user_profile_image_url,
      createdAt: post.date,
    },
    items,
  );
}

export async function resolveTweet(
  env: Env,
  raw: unknown,
  tenant: string,
  fetcher = fetch,
): Promise<Response> {
  const id = tweetId(raw);
  if (!id) return json({ error: "Invalid post URL" }, 400);
  const providers: Provider[] = [];
  if (env.MEDIA_FXTWITTER_ENABLED !== "false") providers.push("fx", "vx");
  if (env.MEDIA_X_BEARER_TOKEN) providers.push("x");
  if (!providers.length) return json({ error: "Provider not configured" }, 503);
  const key = tenant + ":" + providers.join(",") + ":" + id;
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now())
    return json({ tweet: cached.tweet, provider: cached.provider });
  cache.delete(key);
  const deadline = Date.now() + 6500;
  for (const provider of providers) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    try {
      const target = new URL(
        provider === "x"
          ? "https://api.x.com/2/tweets/" + id
          : provider === "vx"
            ? "https://api.vxtwitter.com/i/status/" + id
            : "https://api.fxtwitter.com/2/status/" + id,
      );
      if (provider === "x") {
        target.searchParams.set(
          "tweet.fields",
          "created_at,author_id,attachments,referenced_tweets,note_tweet,edit_history_tweet_ids",
        );
        target.searchParams.set(
          "expansions",
          "author_id,attachments.media_keys,referenced_tweets.id,referenced_tweets.id.author_id",
        );
        target.searchParams.set("user.fields", "profile_image_url,protected");
        target.searchParams.set(
          "media.fields",
          "url,preview_image_url,variants,width,height,alt_text",
        );
      }
      const response = await fetcher(target.href, {
        redirect: "error",
        signal: AbortSignal.timeout(Math.min(remaining, 2000)),
        headers: {
          Accept: "application/json",
          "User-Agent": "OrbMedia/1.0",
          ...(provider === "x"
            ? { Authorization: "Bearer " + env.MEDIA_X_BEARER_TOKEN }
            : {}),
        },
      });
      if (!response.ok) {
        await response.body?.cancel();
        if ([401, 403, 404, 429, 451].includes(response.status))
          return json({ error: "Post unavailable" }, response.status);
        continue;
      }
      const rawBody = await response.text();
      if (rawBody.length > 512000) continue;
      const data = object(JSON.parse(rawBody));
      if (provider === "fx" && data.code !== 200) {
        if ([401, 403, 404, 429, 451].includes(Number(data.code)))
          return json({ error: "Post unavailable" }, Number(data.code));
        continue;
      }
      const tweet =
        provider === "x"
          ? normalizeX(data)
          : provider === "vx"
            ? normalizeVx(data)
            : normalizeFx(data.status);
      if (!tweet || tweet.id !== id)
        return json({ error: "Post unavailable" }, 404);
      if (cache.size >= 200) cache.delete(cache.keys().next().value!);
      cache.set(key, { tweet, provider, expires: Date.now() + 60_000 });
      return json({ tweet, provider });
    } catch {
      continue;
    }
  }
  return json({ error: "Provider unavailable" }, 502);
}
