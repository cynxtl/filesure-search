import { defineConfig, loadEnv } from 'vite';
import type { Connect } from 'vite';
import { createRuntimeSearchHandler } from './api/search.ts';

export default defineConfig({
  // Preserve static assets and exclude the JSON produced by older checkouts.
  publicDir: 'static',
  plugins: [{
    name: 'local-search-api',
    configureServer(server) {
      server.middlewares.use(searchMiddleware(server.config.mode, server.config.envDir));
    },
    configurePreviewServer(server) {
      server.middlewares.use(searchMiddleware(server.config.mode, server.config.envDir));
    },
  }],
});

function searchMiddleware(mode: string, envDir: string | false): Connect.NextHandleFunction {
  const env = envDir ? loadEnv(mode, envDir, ['DATABASE_URL', 'NEON_DEVELOPMENT_ENDPOINT']) : process.env;
  const fetchSearch = createRuntimeSearchHandler(() => env.DATABASE_URL, () => env.NEON_DEVELOPMENT_ENDPOINT);
  return async (req, res, next) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/api/search') return next();
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const response = await fetchSearch(new Request(url, { method: req.method, signal: controller.signal }));
      res.statusCode = response.status;
      response.headers.forEach((value, key) => res.setHeader(key, value));
      res.end(await response.text());
    } catch {
      res.statusCode = 503;
      res.setHeader('cache-control', 'no-store');
      res.setHeader('content-type', 'application/json');
      res.setHeader('retry-after', '1');
      res.end(JSON.stringify({ error: 'Search is temporarily unavailable. Try again.' }));
    }
  };
}
