import {
  githubAuthMode,
  githubToken,
  type GitHubCredentials,
} from "../core/auth/github-auth";
import type { RepositoryPolicy } from "../core/contracts";
import { createFileIntelligence } from "../core/file-intelligence/service";
import { createPulse } from "../core/telemetry/pulse";
import { createWorkerPulseSink, type PulseEnvironment } from "./pulse-sink";

export type WorkerEnvironment = GitHubCredentials &
  RepositoryPolicy &
  PulseEnvironment & {
    ORB_RUNNER_URL?: string;
    ORB_RUNNER_TOKEN?: string;
    ORB_RUNNER_ACCESS_ID?: string;
    ORB_RUNNER_ACCESS_SECRET?: string;
  };

export function createWorkerRuntime(env: WorkerEnvironment) {
  const pulse = createPulse(createWorkerPulseSink(env));
  const transport = {
    fetch: globalThis.fetch.bind(globalThis),
    observe: (started: number, status: number | null) =>
      pulse.record("github.transport", started, status),
  };
  const token = () =>
    githubToken(env, {
      transport,
      observe: (started, status, operation) =>
        pulse.record("github.auth", started, status, operation),
    });
  const fileIntelligence = createFileIntelligence(env, {
    transport,
    token,
    async index(input) {
      const base = new URL(env.ORB_RUNNER_URL ?? "");
      if (
        base.protocol !== "https:" ||
        base.username ||
        base.password ||
        !env.ORB_RUNNER_TOKEN
      )
        throw new Error("Runner not configured");
      const headers = new Headers({
        Authorization: "Bearer " + env.ORB_RUNNER_TOKEN,
        "Content-Type": "application/json",
      });
      if (env.ORB_RUNNER_ACCESS_ID && env.ORB_RUNNER_ACCESS_SECRET) {
        headers.set("CF-Access-Client-Id", env.ORB_RUNNER_ACCESS_ID);
        headers.set("CF-Access-Client-Secret", env.ORB_RUNNER_ACCESS_SECRET);
      }
      const response = await transport.fetch(
        new URL("/v1/files/context", base),
        {
          method: "POST",
          headers,
          redirect: "manual",
          signal: AbortSignal.timeout(25000),
          body: JSON.stringify(input),
        },
      );
      if (!response.ok) throw new Error("Runner HTTP " + response.status);
      return response.json();
    },
  });
  return {
    pulse,
    transport,
    token,
    authMode: () => githubAuthMode(env),
    fileIntelligence,
  };
}
