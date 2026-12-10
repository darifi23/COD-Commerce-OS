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
import productsRoutes from './routes/v1/products.js';
import customersRoutes from './routes/v1/customers.js';
import ordersRoutes from './routes/v1/orders.js';
import importsRoutes from './routes/v1/imports.js';
import financeRoutes from './routes/v1/finance.js';
import reconciliationRoutes from './routes/v1/reconciliation.js';
import dashboardRoutes from './routes/v1/dashboard.js';
import analyticsRoutes from './routes/v1/analytics.js';
import carriersRoutes from './routes/v1/carriers.js';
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
  app.use('/api/v1/products', productsRoutes);
  app.use('/api/v1/customers', customersRoutes);
  app.use('/api/v1/orders', ordersRoutes);
  app.use('/api/v1/imports', importsRoutes);
  app.use('/api/v1/finance', financeRoutes);
  app.use('/api/v1/reconciliation', reconciliationRoutes);
  app.use('/api/v1/dashboard', dashboardRoutes);
  app.use('/api/v1/analytics', analyticsRoutes);
  app.use('/api/v1/carriers', carriersRoutes);
  app.use('/api/v1/audit-logs', auditLogsRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

export default createApp;
