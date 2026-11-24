import { createServer } from 'node:http';
import { readFile, lstat } from 'node:fs/promises';
import { join } from 'node:path';

export const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src ipc: http://ipc.localhost https://ipc.localhost; object-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'";
export const ASSETS = Object.freeze(['index.html', 'lab.css', 'lab.mjs', 'workload.mjs']);

// This is NOT a Next server or an API proxy. Only these frozen local bytes exist.
export async function startLabServer(assetDirectory, port = 9007) {
  const assets = new Map();
  for (const name of ASSETS) {
    const path = join(assetDirectory, name);
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Refusing non-regular lab asset: ${name}`);
    assets.set(`/${name}`, await readFile(path));
  }
  assets.set('/', assets.get('/index.html'));
  const server = createServer((request, response) => {
    response.setHeader('Content-Security-Policy', `${CSP}; frame-ancestors 'none'`);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    const host = `127.0.0.1:${server.address().port}`;
    if (request.headers.host !== host
        || (request.headers.origin && request.headers.origin !== `http://${host}`)
        || request.headers['sec-fetch-site'] === 'cross-site') {
      response.writeHead(403).end('Lab requests must be same-origin loopback.');
      return;
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end('No mutations or API routes in this lab.');
      return;
    }
    const body = assets.get(request.url);
    if (!body) {
      response.writeHead(404).end('No such lab asset. APIs and production routes are disabled.');
      return;
    }
    const type = request.url.endsWith('.mjs') ? 'text/javascript'
      : request.url.endsWith('.css') ? 'text/css' : 'text/html';
    response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
    response.end(request.method === 'HEAD' ? undefined : body);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port, exclusive: true }, resolve);
  }).catch((error) => {
    if (error.code === 'EADDRINUSE') {
      throw new Error(`Port ${port} is occupied. Refusing to reuse or stop another server; use the embedded 'run' mode instead.`);
    }
    throw error;
  });
  return server;
}
