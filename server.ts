import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createApiRouter } from './server/routes';
import { attachWebSocketServer } from './server/realtime';
import { startCleanupScheduler } from './server/cleanup';
import { ensureStoreReady } from './server/store';

async function bootstrap() {
  try {
    await ensureStoreReady();
  } catch (err) {
    console.error('Initial database warmup warning (will retry on request):', err);
  }

  const app = express();
  const isProd = process.env.NODE_ENV === 'production';

  app.set('trust proxy', 1);

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // API Routes
  app.use('/api', createApiRouter());

  // Never fall through to SPA for unknown API paths
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const server = http.createServer(app);
  attachWebSocketServer(server);
  startCleanupScheduler();

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/assets/') || req.path.startsWith('/src/assets/')) {
        res.status(404).end();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Render reverse proxy requires Node keepAliveTimeout > 60s to avoid 502 race conditions
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  const port = Number(process.env.PORT) || 3000;
  server.listen(port, '0.0.0.0', () => {
    console.log(`OnlyUs listening on http://0.0.0.0:${port}`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

bootstrap().catch((err) => {
  console.error('Failed to start OnlyUs server:', err);
  process.exit(1);
});
