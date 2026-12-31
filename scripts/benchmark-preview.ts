import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { prepareCatalog, replaceCatalog } from './catalog-import.ts';
import { searchCatalog } from '../src/server/search-service.ts';
import { createSearchHandler } from '../src/server/search-handler.ts';

const [, , modulePath, v1Dist] = process.argv;
if (!modulePath || !v1Dist) throw new Error('Pass the local PGlite package directory and v1 build directory.');
const { PGlite } = await import(pathToFileURL(resolve(modulePath, 'dist/index.js')).href);
const db = new PGlite();
await db.exec('CREATE SCHEMA filesure');
for (const name of ['001_catalog.sql', '002_search_indexes.sql']) {
  await db.exec(await readFile('db/migrations/' + name, 'utf8'));
}
await replaceCatalog(db, prepareCatalog(await readFile('companies.csv')));
await db.exec('ANALYZE; SET ROLE filesure_runtime');
let pending = Promise.resolve();
const handler = createSearchHandler((input) => {
  const next = pending.then(() => searchCatalog(db, input));
  pending = next.then(() => undefined, () => undefined);
  return next;
});
const { headers: rules } = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8')) as {
  headers: { source: string; headers: { key: string; value: string }[] }[];
};
const securityHeaders = Object.fromEntries(rules.find((rule) => rule.source === '/(.*)')!.headers
  .map(({ key, value }) => [key, value]));
const mime: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
for (const [port, directory] of [[4180, v1Dist], [4181, 'dist']] as const) {
  const root = resolve(directory);
  createServer(async (req, res) => {
    if (port === 4181) for (const [key, value] of Object.entries(securityHeaders)) res.setHeader(key, value);
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1:' + port);
      if (port === 4181 && url.pathname === '/api/search') {
        const response = await handler(new Request(url));
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(await response.text());
        return;
      }
      const path = resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
      if (!path.startsWith(root + sep)) throw new Error('Not found');
      const bytes = await readFile(path);
      res.writeHead(200, { 'content-type': mime[extname(path)] ?? 'application/octet-stream', 'content-length': bytes.length });
      res.end(bytes);
    } catch {
      res.writeHead(404).end();
    }
  }).listen(port, '127.0.0.1', () => console.log('Serving local benchmark on ' + port));
}
