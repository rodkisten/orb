import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { persistInfisicalMachineIdentity } from "../src/infisical-provision.mjs";

test("persists Infisical machine identity atomically without duplicating keys", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-host-infisical-"));
  const envFile = join(root, "env");

  await persistInfisicalMachineIdentity(envFile, {
    clientId: "client-id-12345678",
    clientSecret: "client-secret-1234567890",
  });

  await persistInfisicalMachineIdentity(envFile, {
    clientId: "client-id-87654321",
    clientSecret: "client-secret-0987654321",
  });

  const content = await readFile(envFile, "utf8");
  assert.equal(
    content.match(/^INFISICAL_CLIENT_ID=/gm)?.length,
    1,
  );
  assert.equal(
    content.match(/^INFISICAL_CLIENT_SECRET=/gm)?.length,
    1,
  );
  assert.match(content, /INFISICAL_API_URL=http:\/\/127\.0\.0\.1:8093/);
  assert.match(content, /INFISICAL_DOMAIN=http:\/\/127\.0\.0\.1:8093/);
  assert.match(content, /INFISICAL_CLIENT_ID=client-id-87654321/);
  assert.match(content, /INFISICAL_CLIENT_SECRET=client-secret-0987654321/);

  const mode = (await stat(envFile)).mode & 0o777;
  assert.equal(mode, 0o600);
});

test("rejects unexpected Infisical endpoints and unsafe values", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-host-infisical-"));
  const envFile = join(root, "env");

  await assert.rejects(
    persistInfisicalMachineIdentity(envFile, {
      clientId: "client-id-12345678",
      clientSecret: "client-secret-1234567890",
      apiUrl: "https://secrets-kvm.migos.club",
    }),
    /Invalid Infisical loopback URL/,
  );

  await assert.rejects(
    persistInfisicalMachineIdentity(envFile, {
      clientId: "client-id-12345678",
      clientSecret: "bad\nsecret-1234567890",
    }),
    /Invalid Infisical client secret/,
  );
});
