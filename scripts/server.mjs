import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT || 4174);
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8' };
export const securityHeaders = {
  'Content-Security-Policy': [
    "default-src 'none'", "script-src 'self'", "script-src-attr 'none'",
    // Charts set dimensions and colors on individual elements.
    "style-src 'self'", "style-src-attr 'unsafe-inline'",
    "img-src 'self' data:", "connect-src 'none'", "object-src 'none'",
    "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
    "worker-src 'self'", "manifest-src 'self'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'X-Frame-Options': 'DENY',
};

export async function serve(request, response, production = process.argv.includes('--dist')) {
  const root = production ? path.join(project, 'dist') : project;
  for (const [name, value] of Object.entries(securityHeaders)) response.setHeader(name, value);
  try {
    if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405); response.end(); return; }
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (production && pathname === '/sw.js') {
      // Only the worker needs fetch() for same-origin static files.
      response.setHeader('Content-Security-Policy', securityHeaders['Content-Security-Policy'].replace("connect-src 'none'", "connect-src 'self'"));
    } else if (!['/', '/favicon.svg', '/manifest.webmanifest'].includes(pathname) && !pathname.startsWith('/src/')) throw new Error('Not found');
    const file = path.resolve(root, pathname === '/' ? 'index.html' : `.${pathname}`);
    if (!file.startsWith(root + path.sep) || !(await stat(file)).isFile()) throw new Error('Not found');
    const content = await readFile(file);
    response.writeHead(200, {
      'Content-Type': mime[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    response.end(request.method === 'HEAD' ? undefined : content);
  } catch { response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); response.end('Страница не найдена'); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = http.createServer(serve);
  server.on('error', error => {
    console.error(error.code === 'EADDRINUSE' ? `Порт ${port} уже занят. Откройте http://localhost:${port} или задайте другой PORT.` : error.message);
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => console.log(`Нырок → http://localhost:${port}\nОстановить: Ctrl+C. Данные остаются в браузере.`));
}
