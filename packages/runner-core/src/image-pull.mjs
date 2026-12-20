import { dockerEnvironment } from "./docker-env.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

export function createImagePuller({ dockerConfig, dockerHost }) {
  if (!dockerConfig?.startsWith("/"))
    throw new Error("Invalid Docker configuration");
  return async (image, signal) => {
    if (!/^(?:[a-z0-9][a-z0-9./:_-]*@)?sha256:[a-f0-9]{64}$/.test(image))
      throw new Error("Digest-pinned image required");
    const options = {
      env: dockerEnvironment({ dockerHost, dockerConfig }),
      signal,
      timeout: 120000,
      maxBuffer: 1024 * 1024,
    };
    signal?.throwIfAborted();
    try {
      await exec("/usr/bin/docker", ["image", "inspect", image], options);
      return;
    } catch {
      signal?.throwIfAborted();
    }
    if (image.startsWith("sha256:"))
      throw new Error("Prepared image unavailable");
    try {
      await exec("/usr/bin/docker", ["pull", image], options);
      await exec("/usr/bin/docker", ["image", "inspect", image], options);
    } catch {
      throw new Error("Prepared image unavailable");
    }
  };
}
