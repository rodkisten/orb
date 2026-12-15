import { readSessionInput, runSessionCommand } from "./session-runtime.mjs";

const [baseSha, checkpointSha256, ...argv] = process.argv.slice(2);

async function main() {
  const checkpoint = await readSessionInput(process.stdin);

  process.stderr.write('[orb-runner] {"stage":"session_restore_start"}\n');

  const result = await runSessionCommand({
    cwd: "/scratch",
    baseSha,
    checkpoint,
    checkpointSha256,
    argv,
  });

  if (result.exitCode !== 0) {
    process.exitCode = result.exitCode;
    return;
  }

  process.stderr.write('[orb-runner] {"stage":"session_checkpoint_ready"}\n');

  process.stdout.write(result.checkpoint);
}

main().catch(() => {
  process.stderr.write("[orb-runner] Session execution failed\n");

  process.exitCode = 1;
});
