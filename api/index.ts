import 'dotenv/config';
import express from 'express';
import { createApiRouter } from '../server/routes';
import { ensureStoreReady } from '../server/store';

const app = express();

app.set('trust proxy', 1);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(async (_req, res, next) => {
  try {
    await ensureStoreReady();
    next();
  } catch (err) {
    console.error('Database initialization failed:', err);
    res.status(500).json({ error: 'Database connection is not configured or unavailable.' });
  }
});

app.use('/api', createApiRouter());

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

export default app;
