export function classifyEvidence(contract) {
  const c = contract?.counts ?? {};
  const present = (key) => c[key] > 0;

  const login = ["login", "password", "username"].some(present);

  const nativeAccount = ["accountSwitcher", "profile", "directMessage"].some(
    present,
  );

  const accountNavigation = [
    "notifications",
    "messages",
    "bookmarks",
    "lists",
    "compose",
  ].filter(present).length;

  const interaction = ["reply", "repost", "like"].filter(present).length;

  const nativeTimeline = present("primaryColumn") && present("tweet");

  const semanticTimeline =
    present("main") &&
    present("article") &&
    present("statusLinks") &&
    present("articleGroups");

  const missing = Object.values(c).filter((value) => value === null).length;

  let authentication = "unconfirmed";

  if (login && nativeAccount) {
    authentication = "conflicting";
  } else if (login) {
    authentication = "login-ui-observed";
  } else if (
    nativeAccount &&
    ["login", "password", "username"].every((key) => c[key] === 0)
  ) {
    authentication = "native-account-marker-observed";
  } else if (accountNavigation >= 2 && semanticTimeline) {
    authentication = "probable";
  }

  let timeline = "unconfirmed";

  if (nativeTimeline) {
    timeline = "native";
  } else if (semanticTimeline) {
    timeline = "semantic";
  } else if (present("loading")) {
    timeline = "loading";
  }

  let classification = "insufficient-evidence";

  if (login) {
    classification = "login-markers-present";
  } else if (present("retry")) {
    classification = "retry-markers-present";
  } else if (nativeTimeline) {
    classification = "native-timeline";
  } else if (semanticTimeline) {
    classification = "semantic-timeline";
  } else if (present("loading")) {
    classification = "loading";
  }

  return {
    version: 1,
    classification,
    authentication,
    timeline,
    evidence: {
      nativeAccount,
      accountNavigation,
      interaction,
      nativeTimeline,
      semanticTimeline,
      composer: present("composer"),
      login,
      x3Mounted: present("x3Root"),
      unavailableMarkers: missing,
    },
  };
}
