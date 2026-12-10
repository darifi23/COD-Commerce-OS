import mongoose from 'mongoose';
import { env } from './env.js';
import logger from '../utils/logger.js';

export async function connectDB(uri = env.MONGODB_URI, options = {}) {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000, ...options });
  logger.info(`MongoDB connected: ${mongoose.connection.host}/${mongoose.connection.name}`);
  // Wait for the schema's indexes to exist before serving traffic.
  // Mongoose builds indexes once via Model.init() and never rebuilds
  // them; without this await, early requests can land before a unique
  // index (e.g. AutomationRun idempotency, Expense idempotencyKey)
  // exists and a duplicate slips through — the same root cause that
  // made the QA duplicate-idempotency test fail (see
  // tests/helpers.js startTestDb). Await each model's $init (the build
  // Mongoose already started) rather than ensureIndexes(), which would
  // race it. A failure is logged, not fatal, so a degraded index build
  // can never take the server down on boot.
  try {
    await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
    logger.info('MongoDB indexes ensured');
  } catch (err) {
    logger.warn('MongoDB index build failed on boot — unique-index enforcement may be missing', {
      message: err.message,
    });
  }
  return mongoose.connection;
}

export async function disconnectDB() {
  await mongoose.disconnect();
  logger.info('MongoDB disconnected');
}

export default connectDB;
