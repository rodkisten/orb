import { randomUUID } from "node:crypto";

// Internal engine only. Never expose raw CDP to an untrusted client.
export function createBrowserEngine(context) {
  const ids = new WeakMap();
  const idFor = (page) => {
    if (!ids.has(page)) ids.set(page, randomUUID());
    return ids.get(page);
  };
  const resolve = (id) => {
    const page = context.pages().find((candidate) => idFor(candidate) === id);
    if (!page) throw new Error("Unknown tab");
    return page;
  };
  const finite = (value, min, max) => {
    if (!Number.isFinite(value) || value < min || value > max)
      throw new Error("Invalid input coordinate");
    return value;
  };
  return {
    async tabs() {
      return Promise.all(
        context.pages().map(async (page) => ({
          id: idFor(page),
          url: page.url(),
          title: await page.title().catch(() => ""),
        })),
      );
    },
    async activate(id) {
      await resolve(id).bringToFront();
    },
    async open() {
      return idFor(await context.newPage());
    },
    async navigate(id, address) {
      const url = new URL(address);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password
      )
        throw new Error("Unsupported navigation");
      await resolve(id).goto(url.href, {
        waitUntil: "domcontentloaded",
        timeout: 15000,
      });
    },
    async scroll(id, input) {
      const page = resolve(id);
      const x = finite(input.x, 0, 16384);
      const y = finite(input.y, 0, 16384);
      const deltaX = finite(input.deltaX ?? 0, -4096, 4096);
      const deltaY = finite(input.deltaY ?? 0, -4096, 4096);
      const session = await context.newCDPSession(page);
      try {
        await session.send("Input.dispatchMouseEvent", {
          type: "mouseWheel",
          x,
          y,
          deltaX,
          deltaY,
          buttons: 0,
        });
      } finally {
        await session.detach();
      }
    },
    async screencast(id, onFrame) {
      const session = await context.newCDPSession(resolve(id));
      let closed = false;
      let busy = false;
      const frame = async (event) => {
        if (closed) return;
        try {
          if (!busy) {
            busy = true;
            Promise.resolve()
              .then(() =>
                onFrame({
                  data: event.data,
                  metadata: event.metadata,
                }),
              )
              .catch(() => {})
              .finally(() => {
                busy = false;
              });
          }
        } finally {
          await session
            .send("Page.screencastFrameAck", {
              sessionId: event.sessionId,
            })
            .catch(() => {});
        }
      };
      session.on("Page.screencastFrame", frame);
      try {
        await session.send("Page.startScreencast", {
          format: "jpeg",
          quality: 70,
          maxWidth: 1280,
          maxHeight: 1920,
        });
      } catch (error) {
        session.off("Page.screencastFrame", frame);
        await session.detach();
        throw error;
      }
      return async () => {
        if (closed) return;
        closed = true;
        session.off("Page.screencastFrame", frame);
        try {
          await session.send("Page.stopScreencast");
        } finally {
          await session.detach();
        }
      };
    },
  };
}
