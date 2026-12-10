// Env-validated config — fails fast on missing required vars.
// Required: JWT_ACCESS_SECRET, JWT_REFRESH_SECRET (no defaults, >= 32 chars),
// CLIENT_URL, NODE_ENV, PORT. MONGODB_URI is required except in test, where
// tests use mongodb-memory-server and never touch live Atlas.
// No secret ever has a default value.
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  CLIENT_URL: z.string().url('CLIENT_URL must be a valid URL').default('http://localhost:5173'),
  MONGODB_URI: z.string().min(1).optional(),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  BCRYPT_COST: z.coerce.number().int().min(12).max(15).default(12),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  RATE_LIMIT_AUTH_MAX: z.coerce.number().int().min(1).default(20),
  RATE_LIMIT_AUTH_WINDOW_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .default(15 * 60 * 1000),
  RATE_LIMIT_API_MAX: z.coerce.number().int().min(1).default(300),
  RATE_LIMIT_API_WINDOW_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .default(15 * 60 * 1000),
  RATE_LIMIT_WEBHOOK_MAX: z.coerce.number().int().min(1).default(600),
  RATE_LIMIT_WEBHOOK_WINDOW_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .default(60 * 1000),
  LOG_LEVEL: z.string().default('info'),
  // --- Phase 4: integrations, jobs, WhatsApp (all optional) ---
  QUEUE_DRIVER: z.enum(['in_process', 'bullmq']).default('in_process'),
  REDIS_URL: z.string().optional(),
  INTEGRATION_ENCRYPTION_KEY: z.string().optional(),
  SECRETS_ENCRYPTION_KEY: z.string().optional(),
  WHATSAPP_APP_SECRET: z.string().optional(),
  WHATSAPP_VERIFY_TOKEN: z.string().optional(),
  WHATSAPP_GRAPH_API_VERSION: z.string().default('v27.0'),
  CARRIER_WEBHOOK_SECRET: z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Invalid environment configuration — see .env.example');
}

const env = parsed.data;

// [FIX 6.1] The .env.example placeholders are angle-bracket strings
// longer than 32 characters, so the length check above used to PASS
// with the literal placeholder as the secret — a deployment that copied
// .env.example verbatim would run with a publicly-known JWT secret and
// anyone could forge tokens. Reject placeholder-shaped secrets outright.
for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
  const value = env[key] ?? '';
  if (/[<>]/.test(value) || /change-me|placeholder|example/i.test(value)) {
    throw new Error(
      `Invalid environment configuration — ${key} is still the .env.example placeholder; generate a real random secret (see .env.example)`,
    );
  }
}

// MONGODB_URI is required outside tests. In test, mongodb-memory-server
// supplies the URI per test file; a live Atlas URI must never be used there.
if (env.NODE_ENV !== 'test' && !env.MONGODB_URI) {
  throw new Error('Invalid environment configuration — MONGODB_URI is required outside test');
}

// CLIENT_URL has a dev default only so `npm test` works without a .env;
// in production the deployer must set the real origin (fail fast).
if (env.NODE_ENV === 'production' && process.env.CLIENT_URL === undefined) {
  throw new Error('Invalid environment configuration — CLIENT_URL is required in production');
}

export { env };
export default env;
