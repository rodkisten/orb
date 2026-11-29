import test from "node:test";
import assert from "node:assert/strict";
import { dockerEnvironment } from "../src/docker-env.mjs";
test("dedicated socket routing rejects host daemon and remote TCP", () => {
  assert.throws(() =>
    dockerEnvironment({ dockerHost: "unix:///var/run/docker.sock" }),
  );
  assert.throws(() =>
    dockerEnvironment({ dockerHost: "tcp://localhost:2375" }),
  );
  assert.equal(
    dockerEnvironment({ dockerHost: "unix:///run/user/1001/docker.sock" })
      .DOCKER_HOST,
    "unix:///run/user/1001/docker.sock",
  );
});
