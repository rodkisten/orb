#!/usr/bin/env bash
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
umask 077

# Apply requires an administrator-maintained offline window: no executor logins,
# socket activation, user services or direct administrative operations may start.
[[ $EUID -eq 0 && $# -le 1 ]] || { echo 'Root required' >&2; exit 1; }
mode=${1:---check}
[[ "$mode" == --check || "$mode" == --apply-offline ]] || exit 1
cd /opt/orb-admin/source
/opt/orb-admin/bin/supervisor-preflight.sh
exec 9>/run/lock/orb-runner-supervisor.lock
/usr/bin/flock -n -x 9 || { echo 'Administrative operation active' >&2; exit 1; }

lock=/opt/orb/locks/runner.lifecycle.lock
[[ -f "$lock" && ! -L "$lock" ]] || { echo 'Lifecycle lock missing or unsafe' >&2; exit 1; }
[[ $(stat -c '%u:%h:%a' "$lock") == '0:1:660' ]] || { echo 'Unexpected lifecycle lock metadata' >&2; exit 1; }
exec 8<>"$lock"
/usr/bin/flock -n -x 8 || { echo 'Runner lifecycle active' >&2; exit 1; }

/opt/orb/runtime/bin/node --input-type=module -e '
import { verifyStoppedRunner } from "./packages/runner-core/src/recovery-preflight.mjs";
verifyStoppedRunner();
import { verifyOfflineExecutor } from "./packages/runner-core/src/recovery-offline.mjs";
verifyOfflineExecutor();
console.log(JSON.stringify({ stopped: true, executorOffline: true, lifecycleLocked: true, administrativeLocked: true, mutated: false }));
'

if [[ "$mode" == --apply-offline ]]; then
  [[ $(id -u orb-runner) == 1001 ]] || { echo 'Unexpected executor UID' >&2; exit 1; }
  /usr/sbin/runuser -u orb-runner -- /opt/orb/runtime/bin/node --input-type=module -e '
import { recoverExistingDatabase } from "./packages/runner-core/src/recovery-database.mjs";
const recovered = recoverExistingDatabase("/var/lib/orb-runner/jobs.sqlite");
console.log(JSON.stringify({ recovered, admission: "draining", restarted: false }));
'
fi
