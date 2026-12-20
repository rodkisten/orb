import { handlePrismaSessionRequest } from "./prisma-session-http.mjs";
import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";

const MAX_BODY = 65536;

const actions = new Set([
  "tabs",
  "open",
  "navigate",
  "snapshot",
  "click",
  "fill",
  "press",
  "scroll",
  "wait",
  "close",
]);

function validateNavigationStep(step, result) {
  if (typeof step.url !== "string" || step.url.length > 4096) {
    throw new Error("Invalid URL");
  }

  const url = new URL(step.url);

  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new Error("Invalid URL");
  }

  result.url = url.href;
}

function validateReferenceStep(step, result) {
  if (!Number.isSafeInteger(step.ref) || step.ref < 1 || step.ref > 200) {
    throw new Error("Invalid reference");
  }

  result.ref = step.ref;
}

function validateFillStep(step, result) {
  if (typeof step.text !== "string" || step.text.length > 4096) {
    throw new Error("Invalid text");
  }

  result.text = step.text;
}

function validatePressStep(step, result) {
  const keys = ["Enter", "Escape", "Tab", "ArrowDown", "ArrowUp", "Backspace"];

  if (!keys.includes(step.key)) {
    throw new Error("Invalid key");
  }

  result.key = step.key;
}

function validateScrollStep(step, result) {
  if (!Number.isFinite(step.deltaY) || Math.abs(step.deltaY) > 4096) {
    throw new Error("Invalid scroll");
  }

  result.deltaY = step.deltaY;
}

function validateWaitStep(step, result) {
  if (!Number.isSafeInteger(step.ms) || step.ms < 0 || step.ms > 3000) {
    throw new Error("Invalid wait");
  }

  result.ms = step.ms;
}

function validateStep(step) {
  if (!step || !actions.has(step.action)) {
    throw new Error("Invalid action");
  }

  const { action } = step;
  const result = { action };

  if (["click", "fill", "press"].includes(action)) {
    validateReferenceStep(step, result);
  }

  switch (action) {
    case "navigate":
      validateNavigationStep(step, result);
      break;

    case "fill":
      validateFillStep(step, result);
      break;

    case "press":
      validatePressStep(step, result);
      break;

    case "scroll":
      validateScrollStep(step, result);
      break;

    case "wait":
      validateWaitStep(step, result);
      break;
  }

  return result;
}

export function validatePrismaRequest(input) {
  if (
    !input ||
    !Array.isArray(input.steps) ||
    input.steps.length < 1 ||
    input.steps.length > 24
  ) {
    throw new Error("Invalid batch");
  }

  const steps = input.steps.map(validateStep);

  return { steps };
}

export function publicPrismaJob(job) {
  const { exec_payload: _execPayload, result, ...metadata } = job;

  return {
    ...metadata,
    result: result ? JSON.parse(result) : null,
  };
}

async function handlePrismaHealth(req, reply, projects) {
  req.resume();

  if (req.method !== "GET") {
    return reply(405, {
      error: "Method not allowed",
    });
  }

  const executable = join(
    process.env.HOME,
    ".local/state/prisma-selkies/automation/run-batch.sh",
  );

  const available = await access(executable, constants.X_OK).then(
    () => true,
    () => false,
  );

  return reply(200, {
    version: 1,
    available,
    projectRegistered: projects.has("orb"),
    transport: "private-cdp",
  });
}

async function handlePrismaCreateJob(req, reply, store, projects) {
  if (!projects.has("orb")) {
    return reply(503, {
      error: "Prisma unavailable",
    });
  }

  const chunks = [];
  let size = 0;

  for await (const chunk of req) {
    size += chunk.length;

    if (size > MAX_BODY) {
      return reply(413, {
        error: "Payload too large",
      });
    }

    chunks.push(chunk);
  }

  let batch;

  try {
    batch = validatePrismaRequest(
      JSON.parse(Buffer.concat(chunks).toString("utf8")),
    );
  } catch {
    return reply(400, {
      error: "Invalid Prisma batch",
    });
  }

  const id = store.enqueue({
    project: "orb",
    recipe: "prisma-batch",
    mode: "local",
    exec: batch,
  });

  return reply(202, {
    id,
    state: "queued",
  });
}

function handlePrismaJobRequest(req, reply, url, store, worker) {
  req.resume();

  const match = /^\/prisma\/jobs\/([a-f0-9-]{36})(?:\/(logs|cancel))?$/.exec(
    url.pathname,
  );

  if (!match) {
    return reply(404, {
      error: "Not found",
    });
  }

  const [, id, action] = match;
  const job = store.get(id);

  if (!job || job.recipe !== "prisma-batch") {
    return reply(404, {
      error: "Not found",
    });
  }

  if (req.method === "GET" && !action) {
    return reply(200, publicPrismaJob(job));
  }

  if (req.method === "GET" && action === "logs") {
    const after = Number(url.searchParams.get("after") ?? 0);

    if (!Number.isSafeInteger(after) || after < 0) {
      return reply(400, {
        error: "Invalid cursor",
      });
    }

    return reply(200, store.readLogs(id, after, 64));
  }

  if (req.method === "POST" && action === "cancel") {
    const accepted = worker.cancel(id);

    return reply(accepted ? 202 : 409, {
      accepted,
    });
  }

  return reply(405, {
    error: "Method not allowed",
  });
}

export async function handlePrismaRequest(
  req,
  reply,
  url,
  { store, worker, projects },
) {
  if (url.pathname === "/prisma/sessions") {
    return handlePrismaSessionRequest(req, reply, {
      projects,
    });
  }

  if (url.pathname === "/prisma/health") {
    return handlePrismaHealth(req, reply, projects);
  }

  if (req.method === "POST" && url.pathname === "/prisma/jobs") {
    return handlePrismaCreateJob(req, reply, store, projects);
  }

  return handlePrismaJobRequest(req, reply, url, store, worker);
}
