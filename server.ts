import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createConnectedPlatformRepository } from './server/db/repository';
import { LiveQuizHub } from './server/liveHub';
import { createApiRouter } from './server/routes/api';
import { ensureInitialPlatformUsers } from './server/seedUsers';

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  // Basic security headers (preserving AI Studio iframe compatibility — no X-Frame-Options)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const { repo, databaseId, firestoreNotice } = await createConnectedPlatformRepository();
  await ensureInitialPlatformUsers(repo);

  const liveHub = new LiveQuizHub(repo);
  app.use('/api', createApiRouter(repo, liveHub, { databaseId, firestoreNotice }));

  if (!isProd) {
    // Serve a clean HMR-disabled /@vite/client module so Vite never opens a failing WebSocket
    // while preserving CSS style injection and module helpers.
    app.get('/@vite/client', (_req, res) => {
      res
        .status(200)
        .set({ 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' })
        .end(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends (typeof HTMLElement !== 'undefined' ? HTMLElement : class {}) {
  close() {}
}
`);
    });

    const vite = await createViteServer({
      server: { middlewareMode: true, ws: false, hmr: false, watch: null },
      appType: 'spa',
    });
    app.use(vite.middlewares);

    // SPA fallback for client routes (/login, /admin, /quiz-master, /participant, /docs)
    app.use('*', async (req, res, next) => {
      if (req.originalUrl.startsWith('/api')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      try {
        const indexHtmlPath = path.resolve(process.cwd(), 'index.html');
        let template = fs.readFileSync(indexHtmlPath, 'utf-8');
        template = await vite.transformIndexHtml(req.originalUrl, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  liveHub.attach(httpServer);

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(
      `IMA MSN National Council 2026 Live Quiz Platform running on http://0.0.0.0:${port} [${repo.mode} · db:${databaseId}]`
    );
  });
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason instanceof Error ? reason.message : reason);
});

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
