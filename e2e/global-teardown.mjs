// Stops the staging processes started by global-setup.mjs and removes
// the throwaway mongod data. Kills by pid (setup/teardown are different
// processes); SIGTERM first so the API server can disconnect cleanly,
// SIGKILL after a grace period.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stateFile = path.join(root, 'e2e', '.staging', 'state.json');

function log(...args) {
  // eslint-disable-next-line no-console
  console.log('[e2e teardown]', ...args);
}

function kill(pid, signal = 'SIGTERM') {
  if (!pid) return;
  try {
    process.kill(pid, signal);
  } catch {
    // Already gone.
  }
}

async function globalTeardown() {
  if (!fs.existsSync(stateFile)) {
    log('no state file — nothing to stop');
    return;
  }
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf-8'));
  for (const pid of [state.previewPid, state.apiPid, state.mongodPid]) kill(pid);
  await new Promise((r) => setTimeout(r, 2000));
  for (const pid of [state.previewPid, state.apiPid, state.mongodPid]) {
    try {
      process.kill(pid, 0);
      kill(pid, 'SIGKILL');
    } catch {
      // Gone after SIGTERM.
    }
  }
  if (state.dbPath) fs.rmSync(state.dbPath, { recursive: true, force: true });
  fs.rmSync(path.dirname(stateFile), { recursive: true, force: true });
  log('staging stopped');
}

export default globalTeardown;
