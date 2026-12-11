import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { ROOT } from './config';
import { apiRouter } from './routes';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  app.use('/api', apiRouter());

  // In standalone production mode the backend also serves the built frontend.
  if (!process.env.VERCEL) {
    const web = path.join(ROOT, 'web', 'dist');
    if (fs.existsSync(web)) {
      app.use(express.static(web));
      app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(path.join(web, 'index.html')));
    }
  }

  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[error]', err.message);
    res.status(500).json({ error: 'Something went wrong on the server.' });
  });

  return app;
}

export default createApp();
