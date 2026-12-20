import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");

test("administrative scripts parse as Bash", () => {
  for (const name of [
    "supervisor.sh",
    "supervisor-preflight.sh",
    "upgrade.sh",
    "install.sh",
    "prepare-release.sh",
    "activate-release.sh",
    "refresh-base-images.sh",
  ]) {
    const result = spawnSync("bash", ["-n"], {
      input: read(name),
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
  }
});

test("supervisor is fixed-path and rejects arguments", () => {
  const source = read("supervisor.sh");
  assert.ok(source.includes("$# == 0"));
  assert.ok(source.includes("flock -n 9"));
  assert.ok(source.includes("/opt/orb-admin/source"));
  assert.ok(source.includes("/opt/orb-admin/bin/supervisor-preflight.sh"));
  assert.ok(!source.includes("eval "));
});

test("unit is manual and invokes only the installed supervisor", () => {
  const unit = read("orb-runner-upgrade.service");
  assert.ok(unit.includes("Type=oneshot"));
  assert.ok(
    unit.includes("ExecStart=/usr/bin/bash /opt/orb-admin/bin/supervisor.sh"),
  );
  assert.ok(!unit.includes("[Install]"));
});

test("installer does not start or enable the upgrade unit", () => {
  const source = read("install-supervisor.sh");
  assert.ok(source.includes("systemctl daemon-reload"));
  assert.ok(!/systemctl\s+(start|enable|restart)\b/.test(source));
});

test("supervisor drains before upgrade and resumes after success or verified recovery", () => {
  const source = read("supervisor.sh");
  assert.ok(source.includes("runuser -u orb-runner"));
  assert.ok(
    source.indexOf("control drain") < source.indexOf("record applying"),
  );
  assert.ok(source.includes("s.queued===0 && s.running===0"));
  assert.ok(source.includes("deadline=$((SECONDS + 600))"));
  assert.ok(source.includes("record resume_failed"));
  assert.ok(source.includes("record already_active"));
  assert.ok(source.includes("record failed_recovered"));
  assert.ok(source.includes('"$(identity)" == "$previous"'));
  assert.ok(
    read("install-supervisor.sh").includes(
      "/opt/orb/bin/orb-runner-admission.mjs",
    ),
  );
});

test("request, approval and status are separate operations", () => {
  for (const name of [
    "request-upgrade.sh",
    "approve-upgrade.sh",
    "upgrade-status.sh",
  ]) {
    const result = spawnSync("bash", ["-n"], {
      input: read(name),
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
  }
  assert.ok(!read("request-upgrade.sh").includes("systemctl"));
  assert.ok(
    read("approve-upgrade.sh").includes(
      "systemctl start --no-block orb-runner-upgrade.service",
    ),
  );
  assert.ok(!read("upgrade-status.sh").includes("systemctl start"));
});

test("upgrade preserves compiler and intelligence and checks recovery", () => {
  const source = read("upgrade.sh");
  assert.ok(
    source.includes(
      "/opt/orb/node_modules/typescript /opt/orb/packages/file-intelligence",
    ),
  );
  assert.ok(source.includes("Recovery backup retained"));
  assert.ok(source.includes("Rollback health check failed"));
});

test("installer validates staged entrypoint before replacing source", () => {
  const source = read("install.sh");
  assert.ok(
    source.indexOf('test -f "$stage/src/main.mjs"') <
      source.indexOf("mv /opt/orb/packages/runner-core/src"),
  );
  assert.ok(source.includes('node --check "$stage/src/main.mjs"'));
});

test("release preparation does not activate or stop the runner", () => {
  const source = read("prepare-release.sh");
  assert.ok(source.includes("/opt/orb/runner-releases"));
  assert.ok(source.includes("node_modules/typescript"));
  assert.ok(source.includes('mv -T "$stage" "$base/$sha"'));
  assert.ok(!/systemctl\\s+(start|stop|restart)\\b/.test(source));
});

test("runtime activation is independent from runner base image publication", () => {
  const activation = read("activate-release.sh");
  const refresh = read("refresh-base-images.sh");
  const workflow = readFileSync(
    new URL("../../.github/workflows/runner-base-images.yml", import.meta.url),
    "utf8",
  );

  assert.ok(
    activation.includes('cp -a /etc/orb-runner.env "$backup/orb-runner.env"'),
  );
  assert.ok(
    !activation.includes('bash "$root/deploy/runner/refresh-base-images.sh"'),
  );
  assert.ok(
    activation.includes('cp -a "$backup/orb-runner.env" /etc/orb-runner.env'),
  );

  for (const key of [
    "ORB_RUNNER_BASE_IMAGE",
    "ORB_RUNNER_NPM_IMAGE",
    "ORB_RUNNER_RUST_IMAGE",
    "ORB_RUNNER_PYTHON_IMAGE",
  ])
    assert.ok(refresh.includes(key));

  assert.ok(refresh.includes("docker buildx imagetools inspect"));
  assert.ok(refresh.includes("docker pull"));
  assert.ok(refresh.includes("docker run --rm"));
  assert.ok(refresh.includes("--entrypoint git"));
  assert.ok(refresh.includes("runner-base-$profile"));
  assert.ok(!refresh.includes("docker buildx build"));
  assert.ok(!refresh.includes("publish-images.sh"));
  assert.ok(!refresh.includes("/var/lib/orb-runner/.base-refresh."));

  assert.ok(workflow.includes("packages: write"));
  assert.ok(workflow.includes("matrix:"));
  assert.ok(workflow.includes("profile: [node, rust, python]"));
  assert.ok(workflow.includes('--tag "$image:$RELEASE_SHA"'));
  assert.ok(workflow.includes('--tag "$image:prepared"'));
  assert.ok(workflow.includes("--entrypoint git"));
});

test("atomic activation preserves previous unit and checks live identity", () => {
  const source = read("activate-release.sh");
  assert.ok(source.includes('mv -Tf "$temp/current" "$current"'));
  assert.ok(source.includes('healthy "$sha"'));
  assert.ok(source.includes('swap "$previous"'));
  assert.ok(
    read("supervisor.sh").includes("deploy/runner/activate-release.sh"),
  );
  assert.ok(
    read("orb-runner-atomic.service").includes(
      "/opt/orb/runner-current/packages/runner-core/src/main.mjs",
    ),
  );
});

test("candidate is readable by the runner service before activation", () => {
  const source = read("prepare-release.sh");
  assert.ok(source.includes('chmod -R a+rX "$stage"'));
  assert.ok(source.includes('runuser -u orb-runner -- "$node" --check'));
  assert.ok(source.includes("await import(process.argv[1])"));
});

test("runner entrypoints share the protected lifecycle lock", () => {
  const lock = "/opt/orb/locks/runner.lifecycle.lock";

  for (const name of ["orb-runner.service", "orb-runner-atomic.service"]) {
    const source = read(name);
    assert.ok(
      source.includes(
        "ExecStart=/usr/bin/flock --exclusive --nonblock --no-fork " + lock,
      ),
    );
  }
});

test("every installation path provisions the lifecycle lock", () => {
  for (const name of [
    "install.sh",
    "install-supervisor.sh",
    "activate-release.sh",
  ]) {
    assert.ok(read(name).includes("provision-lifecycle-lock.sh"));
  }

  assert.ok(
    read("upgrade.sh").includes('bash "$root/deploy/runner/install.sh"'),
  );
});

test("lifecycle lock provisioning preserves the protected inode", () => {
  const source = read("provision-lifecycle-lock.sh");

  assert.ok(source.includes("assert_protected_directory /opt"));
  assert.ok(source.includes("assert_protected_directory /opt/orb"));
  assert.ok(source.includes("noclobber"));
  assert.ok(source.includes("! -L"));
  assert.ok(source.includes("stat -c %h"));
  assert.ok(source.includes("chown root:orb-runner"));
  assert.ok(source.includes("chmod 0660"));
  assert.ok(!source.includes("rm -"));
});
