// E2E staging harness — Phase 6 task 6.3.
// Starts, before any test:
//   1. a throwaway local mongod (cached mongodb-memory-server binary,
//      its own dbpath under e2e/.staging — never live Atlas),
//   2. the real API server (apps/server/src/index.js) against that mongod,
//   3. the production client build served by `vite preview` on :5173.
// globalTeardown stops all three. State (pids, ports, paths) is shared
// through e2e/.staging/state.json because setup and teardown run in
// different processes.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stagingDir = path.join(root, 'e2e', '.staging');
const stateFile = path.join(stagingDir, 'state.json');

export const API_PORT = 5000;
export const CLIENT_PORT = 5173;
export const API_URL = `http://localhost:${API_PORT}`;
export const CLIENT_URL = `http://localhost:${CLIENT_PORT}`;

function log(...args) {
  // eslint-disable-next-line no-console
  console.log('[e2e staging]', ...args);
}

async function waitFor(url, { timeoutMs = 60000, label = url } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 404) return;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timed out waiting for ${label} (${url}): ${lastErr?.message || 'no response'}`);
}

function spawnDetached(command, args, { cwd, env, logFile } = {}) {
  const out = logFile ? fs.openSync(logFile, 'a') : 'pipe';
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
    detached: true,
    stdio: ['ignore', out, out],
  });
  if (!logFile) {
    child.stdout.on('data', (d) => log(`[${command}]`, String(d).trim().slice(0, 500)));
    child.stderr.on('data', (d) => log(`[${command} ERR]`, String(d).trim().slice(0, 500)));
  }
  child.unref();
  return child;
}

async function globalSetup() {
  fs.rmSync(stagingDir, { recursive: true, force: true });
  const dbPath = path.join(stagingDir, 'mongo-data');
  fs.mkdirSync(dbPath, { recursive: true });

  const mongodBin = path.join(os.homedir(), '.cache', 'mongodb-binaries', 'mongod-x64-ubuntu-8.2.6');
  if (!fs.existsSync(mongodBin)) {
    throw new Error(
      `Cached mongod binary not found at ${mongodBin}. Run the server test suite once ` +
        `(it downloads the binary via mongodb-memory-server) or set it up manually.`,
    );
  }
  const mongoPort = 27099;
  const mongod = spawnDetached(mongodBin, [
    '--dbpath', dbPath,
    '--port', String(mongoPort),
    '--bind_ip', '127.0.0.1',
    '--quiet',
  ], { logFile: path.join(stagingDir, 'mongod.log') });
  // mongod has no HTTP health endpoint — probe the TCP port directly.
  const net = await import('node:net');
  const mongoDeadline = Date.now() + 30000;
  for (;;) {
    const ok = await new Promise((resolve) => {
      const socket = net.connect(mongoPort, '127.0.0.1');
      socket.once('connect', () => { socket.destroy(); resolve(true); });
      socket.once('error', () => resolve(false));
    });
    if (ok) break;
    if (Date.now() > mongoDeadline) throw new Error('Timed out waiting for mongod');
    await new Promise((r) => setTimeout(r, 500));
  }
  log(`mongod up on 127.0.0.1:${mongoPort} (pid ${mongod.pid})`);

  const apiEnv = {
    NODE_ENV: 'development',
    PORT: String(API_PORT),
    CLIENT_URL,
    MONGODB_URI: `mongodb://127.0.0.1:${mongoPort}/cod-e2e`,
    JWT_ACCESS_SECRET: 'e2e-access-secret-must-be-at-least-32-chars-long-0123456789',
    JWT_REFRESH_SECRET: 'e2e-refresh-secret-must-be-at-least-32-chars-long-0123456789',
    JWT_ACCESS_EXPIRES_IN: '15m',
    JWT_REFRESH_EXPIRES_DAYS: '7',
    BCRYPT_COST: '12',
    LOG_LEVEL: 'error',
    RATE_LIMIT_AUTH_MAX: '1000',
    RATE_LIMIT_API_MAX: '10000',
    INTEGRATION_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  };
  const api = spawnDetached('node', ['src/index.js'], {
    cwd: path.join(root, 'apps', 'server'),
    env: apiEnv,
  });
  await waitFor(`${API_URL}/health`, { timeoutMs: 60000, label: 'API /health' });
  log(`API up on :${API_PORT} (pid ${api.pid})`);

  // vite is hoisted to the workspace root by npm workspaces.
  const preview = spawnDetached(
    'node',
    [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(CLIENT_PORT), '--strictPort'],
    { cwd: path.join(root, 'apps', 'client'), env: {} },
  );
  await waitFor(CLIENT_URL, { timeoutMs: 60000, label: 'client preview' });
  log(`client preview up on :${CLIENT_PORT} (pid ${preview.pid})`);

  fs.writeFileSync(
    stateFile,
    JSON.stringify({ mongodPid: mongod.pid, apiPid: api.pid, previewPid: preview.pid, mongoPort, dbPath }, null, 2),
  );
}

export default globalSetup;
