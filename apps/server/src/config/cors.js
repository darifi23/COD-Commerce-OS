// CORS allow-list from env — credentials: true, never a wildcard origin
// with credentials. CLIENT_URL may be a comma-separated list.
import { env } from './env.js';

export function corsOrigins() {
  return env.CLIENT_URL.split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}

export function corsOptions() {
  const allowed = corsOrigins();
  return {
    origin(origin, callback) {
      // No Origin header (curl, supertest, server-to-server) is allowed.
      if (!origin) return callback(null, true);
      if (allowed.includes(origin)) return callback(null, true);
      // Disallowed origin: no CORS headers (the browser blocks the read),
      // but do NOT error here — the request continues to the server-side
      // csrfOriginCheck, which is the enforcement that returns 403.
      return callback(null, false);
    },
    credentials: true,
  };
}

export default corsOptions;
