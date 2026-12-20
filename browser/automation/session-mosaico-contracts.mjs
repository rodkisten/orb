import { normalizeContract } from "./contract-registry.mjs";

const loginFlag =
  "__relay_internal__pv__xclientsfeaturesappviewerisloggedinrelayprovider";
const specifications = {
  membership: {
    operation: "listAddMemberSlotQuery",
    method: "GET",
    variables: ["cursor", "userId", "viewerId", loginFlag],
  },
  add: {
    operation: "ListMemberAdd",
    method: "POST",
    variables: ["listId", "userId"],
  },
};

function equalKeys(left, right) {
  return [...left].sort().join(",") === [...right].sort().join(",");
}

export async function resolveMosaicoContract(
  registry,
  action,
  now = Date.now(),
) {
  const spec = specifications[action];

  if (!spec) throw new Error("UNSUPPORTED_LIST_ACTION");

  const entries = [];

  for (let index = 0; index < 100; index++) {
    const page = await registry.page(index);

    if (!page || !Array.isArray(page.entries))
      throw new Error("CONTRACT_UNAVAILABLE");

    entries.push(
      ...page.entries.filter(
        (entry) => entry.key === spec.method + ":" + spec.operation,
      ),
    );

    if ((index + 1) * page.pageSize >= page.total) break;
  }

  const latest = entries.sort((a, b) => b.lastSeen - a.lastSeen)[0];

  if (
    !latest ||
    !Number.isFinite(latest.lastSeen) ||
    latest.lastSeen < now - 86400000
  ) {
    throw new Error("CONTRACT_UNAVAILABLE");
  }

  const contract = normalizeContract(latest.contract);

  if (
    !contract ||
    contract.operation !== spec.operation ||
    contract.method !== spec.method ||
    !equalKeys(contract.variables, spec.variables) ||
    contract.features.length ||
    contract.fieldToggles?.length ||
    !contract.responseSchema
  ) {
    throw new Error("CONTRACT_DRIFT");
  }

  return contract;
}
