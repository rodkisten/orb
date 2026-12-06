export function dockerEnvironment({ dockerHost, dockerConfig } = {}) {
  const env = { PATH: "/usr/bin:/bin" };
  if (dockerHost !== undefined) {
    if (!/^unix:\/\/\/run\/user\/[0-9]+\/docker\.sock$/.test(dockerHost))
      throw new Error("Dedicated rootless Docker socket required");
    env.DOCKER_HOST = dockerHost;
  }
  if (dockerConfig !== undefined) {
    if (!dockerConfig.startsWith("/"))
      throw new Error("Absolute Docker config required");
    env.DOCKER_CONFIG = dockerConfig;
  }
  return env;
}
