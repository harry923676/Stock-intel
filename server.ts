import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { app } from './api/_lib/createApp.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  if (isProd) {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req: Request, res: Response) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'API route not found' });
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      plugins: [
        {
          name: 'disable-vite-client-ws',
          enforce: 'post',
          transform(code, id) {
            const cleanId = id.split('?', 1)[0].replace(/\\/g, '/');
            if (!cleanId.endsWith('/vite/dist/client/client.mjs')) {
              return null;
            }
            const next = code
              .replace(
                'transport.connect(createHMRHandler(handleMessage));',
                '/* Vite HMR WebSocket disabled in middleware mode */'
              )
              .replace('wsTransport.send(data);', 'return Promise.resolve();');
            if (next === code) {
              return null;
            }
            return { code: next, map: null };
          },
        },
      ],
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`StockIntel AI server listening on http://localhost:${PORT}`);
  });
  server.on('error', (err) => {
    console.error('StockIntel AI HTTP server error:', err);
    process.exit(1);
  });
}

startServer().catch((err) => {
  console.error('Failed to start StockIntel AI server:', err);
  process.exit(1);
});
