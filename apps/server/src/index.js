// COD Commerce OS — server entry point (Phase 1).
// Loads env (fails fast on missing required vars), connects to MongoDB,
// then starts the HTTP server. A failed DB connection is fatal — the
// Phase 0 stub's "start without a database" behaviour is gone.
import { env } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { createApp } from './app.js';
import { activeDriver } from './jobs/queue.js';
import logger from './utils/logger.js';

async function start() {
  await connectDB();
  // BullMQ worker (only when QUEUE_DRIVER=bullmq + REDIS_URL are set;
  // the in-process queue needs no worker process).
  if (activeDriver() === 'bullmq') {
    const { startWorker } = await import('./jobs/bullmqQueue.js');
    await startWorker();
    logger.info('BullMQ worker started (QUEUE_DRIVER=bullmq)');
  }
  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info(`COD Commerce OS server listening on port ${env.PORT} (NODE_ENV=${env.NODE_ENV})`);
  });

  const shutdown = async (signal) => {
    logger.info(`Received ${signal} — shutting down`);
    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch((err) => {
  logger.error('Failed to start server', { message: err.message });
  process.exit(1);
});
