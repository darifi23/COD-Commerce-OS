// COD Commerce OS — server entry point (Phase 0 stub).
// Loads env, connects to MongoDB ONLY if MONGODB_URI is set, and starts a
// minimal Express app with a /health endpoint.
// API routes, auth, workspaces, orders, finance, etc. are Phase 1+ work and
// are intentionally NOT implemented here. Nothing below is fake functionality:
// there are no routes other than /health.
import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import mongoose from 'mongoose';

const PORT = process.env.PORT || 5000;
const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:5173';

const app = express();

app.use(helmet());
app.use(cors({ origin: CLIENT_URL, credentials: true }));
app.use(express.json({ limit: '1mb' }));

app.get('/health', (req, res) => {
  res.json({ success: true, status: 'ok' });
});

async function start() {
  if (process.env.MONGODB_URI) {
    try {
      await mongoose.connect(process.env.MONGODB_URI);
      console.log('MongoDB connected');
    } catch (err) {
      console.error('MongoDB connection failed:', err.message);
      console.error('Server will still start without a database (Phase 0 stub).');
    }
  } else {
    console.log('MONGODB_URI not set — starting without a database connection (Phase 0 stub).');
  }

  app.listen(PORT, () => {
    console.log(`COD Commerce OS server (Phase 0 stub) listening on port ${PORT}`);
  });
}

start();
