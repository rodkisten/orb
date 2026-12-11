import { readdirSync, readFileSync, lstatSync } from 'node:fs';

const executorUid = 1001;
const socket = '/run/user/1001/docker.sock';

// Requires administrative exclusion of new executor processes throughout recovery.
export function verifyOfflineExecutor({
  list = () => readdirSync('/proc'),
  readStatus = (pid) => readFileSync('/proc/' + pid + '/status', 'utf8'),
  inspectSocket = () => lstatSync(socket),
} = {}) {
  try {
    inspectSocket();
    throw new Error('Executor socket still exists');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  for (const pid of list().filter((name) => /^\d+$/.test(name))) {
    let status;
    try {
      status = readStatus(pid);
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ESRCH') continue;
      throw error;
    }
    const match = /^Uid:\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*$/m.exec(status);
    if (!match) throw new Error('Process ownership unavailable');
    if (match.slice(1).some((uid) => Number(uid) === executorUid))
      throw new Error('Executor account still has processes: ' + pid);
  }
}
