import { createSessionClient } from "./session-client.mjs";

try {
  const client = createSessionClient({
    path: "/run/prisma/sessions.sock",
    timeoutMs: 3000,
  });

  const health = await client.health();
  const memory = await client.memoryHealth();
  const inspector = await client.request("network.status", {
    captureId: "00000000-0000-4000-8000-000000000000",
  });

  if (
    health.state !== "running" ||
    memory?.state !== "ready" ||
    health.networkInspector !== true ||
    health.contractRegistry?.state !== "ready" ||
    inspector !== null
  ) {
    throw new Error("Session service unavailable");
  }

  console.log(
    JSON.stringify({
      available: true,
      state: health.state,
      sessions: health.sessions,
      capacity: health.capacity,
      manual: health.manual,
      busy: health.busy,
      networkInspector: health.networkInspector,
      networkCaptures: health.networkCaptures,
      contractRegistry: health.contractRegistry,
      memory,
    }),
  );
} catch {
  console.error("Prisma session service unavailable");
  process.exitCode = 1;
}
