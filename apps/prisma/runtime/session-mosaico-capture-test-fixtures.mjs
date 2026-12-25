export function bookmarkTimeline(tweetId = '123', authorId = '456') {
  const result = {
    rest_id: tweetId,
    legacy: { user_id_str: authorId },
  };

  const entries = [
    {
      content: {
        itemContent: {
          tweet_results: { result },
        },
      },
    },
  ];

  return {
    bookmark_timeline_v2: {
      timeline: {
        instructions: [{ entries }],
      },
    },
  };
}
