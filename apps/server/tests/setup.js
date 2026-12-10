// Test setup — runs before every test file, before any app module is imported.
// Test-only secrets (never real credentials; tests never touch live Atlas).
process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.PORT = '5000';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-must-be-at-least-32-chars-long-0123456789';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-must-be-at-least-32-chars-long-0123456789';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.JWT_REFRESH_EXPIRES_DAYS = '7';
process.env.BCRYPT_COST = '12';
process.env.LOG_LEVEL = 'error';
// Phase 4: test-only encryption key for integration credentials (never a
// real key; tests use mongodb-memory-server and never touch live Atlas).
// 64 hex chars = 32 bytes for AES-256-GCM.
process.env.INTEGRATION_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
// Generous auth limit by default so auth-flow tests never trip it;
// tests/rateLimit.test.js overrides this to 5 before importing the app.
process.env.RATE_LIMIT_AUTH_MAX = process.env.RATE_LIMIT_AUTH_MAX || '200';
process.env.RATE_LIMIT_API_MAX = process.env.RATE_LIMIT_API_MAX || '1000';
// mongodb-memory-server downloads are cached; never use a live URI here.
delete process.env.MONGODB_URI;
