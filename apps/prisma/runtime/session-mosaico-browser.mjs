// Fixed page-local code. Only sanitized identity, membership and rate evidence
// can cross CDP. The native web-client credentials never leave the X page.
export async function xListPageOperation(input) {
  function identity() {
    if (!["https://x.com", "https://twitter.com"].includes(location.origin)) {
      throw new Error("ORIGIN_MISMATCH");
    }

    const account = document.cookie.match(
      /(?:^|;\s*)twid=(?:u%3D|u=)(\d+)/,
    )?.[1];

    if (!account || (input.accountId && input.accountId !== account)) {
      throw new Error("ACCOUNT_MISMATCH");
    }

    return account;
  }

  async function discoverBearer() {
    const resources = [
      ...new Set([
        ...Array.from(document.scripts, (script) => script.src),
        ...performance.getEntriesByType("resource").map((entry) => entry.name),
      ]),
    ]
      .filter((source) => {
        try {
          const url = new URL(source);

          return (
            url.origin === "https://abs.twimg.com" &&
            /\.m?js$/.test(url.pathname) &&
            !url.search &&
            !url.hash
          );
        } catch {
          return false;
        }
      })
      .sort(
        (a, b) => Number(b.includes("/main.")) - Number(a.includes("/main.")),
      )
      .slice(0, 48);

    for (let index = 0; index < resources.length; index += 4) {
      const texts = await Promise.all(
        resources.slice(index, index + 4).map(async (url) => {
          try {
            const response = await fetch(url, {
              credentials: "omit",
              redirect: "error",
              signal: AbortSignal.timeout(4000),
            });

            if (!response.ok) return "";

            const text = await response.text();

            return text.length <= 16000000 ? text : "";
          } catch {
            return "";
          }
        }),
      );

      for (const text of texts) {
        const token = text.match(/AAAA[A-Za-z0-9%_-]{70,250}/)?.[0];

        if (token) return token;
      }
    }

    throw new Error("CLIENT_UNAVAILABLE");
  }

  function cooldown(response) {
    const now = Date.now();
    const reset = response.headers.get("x-rate-limit-reset");
    const remaining = response.headers.get("x-rate-limit-remaining");
    const retry = response.headers.get("Retry-After");
    const timestamp = reset && /^\d+$/.test(reset) ? Number(reset) * 1000 : 0;
    const resetAt =
      Number.isSafeInteger(timestamp) && timestamp > now ? timestamp + 1000 : 0;
    const retryAt =
      retry && /^\d+$/.test(retry)
        ? now + Number(retry) * 1000
        : Date.parse(retry ?? "");

    if (response.status === 429)
      return Math.max(
        now + 300000,
        resetAt,
        Number.isSafeInteger(retryAt) ? retryAt : 0,
      );

    return remaining === "0" ? resetAt : 0;
  }

  async function request(bearer, variables) {
    const contract = input.contract;
    const url = new URL(contract.endpoint);
    const suffix = "/graphql/" + contract.queryId + "/" + contract.operation;

    if (
      ![
        "https://x.com",
        "https://api.x.com",
        "https://twitter.com",
        "https://api.twitter.com",
      ].includes(url.origin) ||
      ![suffix, "/i/api" + suffix, "/api" + suffix].includes(url.pathname) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error("CONTRACT_DRIFT");

    const write = input.action === "add";

    if (
      write &&
      (contract.method !== "POST" || contract.operation !== "ListMemberAdd")
    )
      throw new Error("CONTRACT_DRIFT");

    if (
      !write &&
      (contract.method !== "GET" ||
        contract.operation !== "listAddMemberSlotQuery")
    )
      throw new Error("CONTRACT_DRIFT");

    if (!write) url.searchParams.set("variables", JSON.stringify(variables));

    const csrf = document.cookie.match(/(?:^|;\s*)ct0=([^;]+)/)?.[1];

    if (!csrf) throw new Error("CLIENT_UNAVAILABLE");

    // No awaits between the final identity/lease check and native fetch.
    identity();

    if (
      write &&
      (!Number.isSafeInteger(input.leaseUntil) ||
        Date.now() >= input.leaseUntil - 5000)
    ) {
      throw new Error("LEASE_LOST");
    }

    let response;

    try {
      response = await fetch(url, {
        method: contract.method,
        credentials: "include",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        headers: {
          authorization: "Bearer " + bearer,
          "x-csrf-token": decodeURIComponent(csrf),
          "x-twitter-active-user": "yes",
          "x-twitter-auth-type": "OAuth2Session",
          "content-type": "application/json",
        },
        ...(write
          ? { body: JSON.stringify({ variables, queryId: contract.queryId }) }
          : {}),
      });
    } catch {
      throw new Error(write ? "MUTATION_UNCERTAIN" : "TRANSPORT_UNAVAILABLE");
    }

    identity();

    const until = cooldown(response);

    if (response.status === 429) return { code: "RATE_LIMITED", until };

    if (!response.ok)
      throw new Error(write ? "MUTATION_UNCERTAIN" : "UPSTREAM_REJECTED");

    let body;

    try {
      body = await response.json();
    } catch {
      throw new Error(write ? "MUTATION_UNCERTAIN" : "INVALID_RESPONSE");
    }

    if (Array.isArray(body?.errors) && body.errors.length) {
      throw new Error(write ? "MUTATION_UNCERTAIN" : "GRAPHQL_REJECTED");
    }

    if (!body?.data)
      throw new Error(write ? "MUTATION_UNCERTAIN" : "INVALID_RESPONSE");

    return { data: body.data, until };
  }

  async function membership(bearer, accountId) {
    const seen = new Set();

    let cursor = null;

    for (let index = 0; index < 40; index++) {
      const result = await request(bearer, {
        cursor,
        userId: input.userId,
        viewerId: accountId,
        __relay_internal__pv__xclientsfeaturesappviewerisloggedinrelayprovider: true,
      });

      if (result.code) return result;

      const slice =
        result.data?.user_result_by_rest_id?.result?.ownerships_slice;

      if (!Array.isArray(slice?.items)) throw new Error("INVALID_RESPONSE");

      const list = slice.items.find(
        (item) => item?.list?.rest_id === input.listId,
      )?.list;

      if (list) {
        if (typeof list.is_member !== "boolean" || list.is_owner === false)
          throw new Error("OWNERSHIP_UNCONFIRMED");

        return {
          code: "OK",
          owned: true,
          member: list.is_member,
          until: result.until,
        };
      }

      const info = slice.slice_info;
      const next = info?.next_cursor ?? info?.nextCursor;

      if (typeof next !== "string" || !next) {
        if (!info || info.has_next_page === true || info.hasNextPage === true)
          throw new Error("PAGINATION_UNCONFIRMED");

        return { code: "OK", owned: false, member: false, until: result.until };
      }

      if (seen.has(next)) throw new Error("PAGINATION_UNCONFIRMED");

      if (result.until > Date.now())
        return { code: "RATE_LIMITED", until: result.until };

      seen.add(next);
      cursor = next;
    }

    throw new Error("PAGINATION_UNCONFIRMED");
  }

  try {
    const accountId = identity();

    if (input.action === "identity") return { code: "OK", accountId };

    const bearer = await discoverBearer();

    identity();

    if (input.action === "membership")
      return await membership(bearer, accountId);

    if (input.action !== "add") return { code: "UNSUPPORTED_LIST_ACTION" };

    const result = await request(bearer, {
      listId: input.listId,
      userId: input.userId,
    });

    if (result.code) return result;

    if (typeof result.data?.list_member_add_v4?.__typename !== "string") {
      return { code: "MUTATION_UNCERTAIN" };
    }

    return { code: "ACKNOWLEDGED", until: result.until };
  } catch (error) {
    const codes = new Set([
      "ACCOUNT_MISMATCH",
      "ORIGIN_MISMATCH",
      "CLIENT_UNAVAILABLE",
      "CONTRACT_DRIFT",
      "LEASE_LOST",
      "MUTATION_UNCERTAIN",
      "TRANSPORT_UNAVAILABLE",
      "UPSTREAM_REJECTED",
      "GRAPHQL_REJECTED",
      "INVALID_RESPONSE",
      "OWNERSHIP_UNCONFIRMED",
      "PAGINATION_UNCONFIRMED",
    ]);

    return {
      code: codes.has(error?.message) ? error.message : "TRANSPORT_UNAVAILABLE",
    };
  }
}
