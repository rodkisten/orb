// Repository names are not individually registered: configured entries seed
// trusted GitHub owner namespaces. GitHub still enforces credential permissions.
export function repositoryInScope(repository, configuredRepositories) {
  if (typeof repository !== "string") return false;
  const match = /^([a-z0-9-]{1,39})\/([a-z0-9_.-]{1,100})$/i.exec(repository);
  if (!match || match[2] === "." || match[2] === "..") return false;
  const owner = match[1].toLowerCase();
  return configuredRepositories.some((entry) => {
    const configured =
      typeof entry === "string" &&
      /^([a-z0-9-]{1,39})\/[a-z0-9_.-]{1,100}$/i.exec(entry.trim());
    return !!configured && configured[1].toLowerCase() === owner;
  });
}
