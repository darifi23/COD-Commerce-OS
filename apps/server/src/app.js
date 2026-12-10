// Express app factory — testable without listen().
// Middleware order: helmet → CORS (allow-list) → cookies → JSON →
// logging → rate limits → CSRF origin check → routes → 404 → error handler.
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import { env } from './config/env.js';
import { corsOptions } from './config/cors.js';
import { apiLimiter } from './middleware/rateLimit.js';
import { csrfOriginCheck } from './middleware/csrfOriginCheck.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requireAuth } from './middleware/auth.js';
import authRoutes from './routes/v1/auth.js';
import workspacesRoutes, { acceptInviteHandler } from './routes/v1/workspaces.js';
import storesRoutes from './routes/v1/stores.js';
import auditLogsRoutes from './routes/v1/auditLogs.js';
import { asyncHandler } from './utils/asyncHandler.js';
import mongoose from 'mongoose';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors(corsOptions()));
  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true }));
  if (env.NODE_ENV !== 'test') app.use(morgan('dev'));
  app.use('/api/v1', apiLimiter);
  app.use('/api/v1', csrfOriginCheck);

  app.get('/health', (_req, res) =>
    res.json({
      success: true,
      data: {
        status: 'ok',
        version: '0.1.0',
        db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      },
      meta: null,
      error: null,
    }),
  );
  app.get('/version', (_req, res) =>
    res.json({ success: true, data: { apiVersion: 'v1', version: '0.1.0' }, meta: null, error: null }),
  );

  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/workspaces', workspacesRoutes);
  // Invite-accept by emailed link: POST /api/v1/invites/:token/accept
  app.post('/api/v1/invites/:token/accept', requireAuth, asyncHandler(acceptInviteHandler));
  app.use('/api/v1/stores', storesRoutes);
  app.use('/api/v1/audit-logs', auditLogsRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

export default createApp;
