import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
]);
const maxBytes = 64 * 1024;
const jsonType = /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i;

function json(res, status, value) {
  const text = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(text);
}

function reject(res, status, error) {
  // A rejected request may still have an unread body.
  res.shouldKeepAlive = false;
  json(res, status, { error });
}

function authorized(headers, session) {
  const tokens = headers['x-cordette-session'];
  if (tokens?.length !== 1) return false;
  const candidate = Buffer.from(tokens[0]);
  return candidate.length === session.length && timingSafeEqual(candidate, session);
}

async function readObject(req, res) {
  const types = req.headersDistinct['content-type'];
  if (types?.length !== 1 || !jsonType.test(types[0]) || req.headersDistinct['content-encoding']) {
    return reject(res, 415, 'expected-json');
  }
  if (Number(req.headers['content-length']) > maxBytes) {
    return reject(res, 413, 'body-too-large');
  }
  const chunks = [];
  let size = 0;
  // Preserve the socket until the 413 response has been sent, even for chunked uploads.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) return reject(res, 413, 'body-too-large');
    chunks.push(chunk);
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size));
    const body = JSON.parse(text);
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {
    // Do not echo fragments of a configuration in a parser diagnostic.
  }
  return reject(res, 400, 'invalid-json');
}

async function serve(req, res, base, session, runtime) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");

  const { host, origin } = req.headersDistinct;
  if (host?.length !== 1 || host[0] !== base.host) return reject(res, 403, 'invalid-host');
  if ((req.method === 'POST' || origin) && (origin?.length !== 1 || origin[0] !== base.origin)) {
    return reject(res, 403, 'invalid-origin');
  }

  const file = files.get(req.url);
  const manage = req.url === '/api/manage';
  if (!file && !manage && req.url !== '/api/state') return reject(res, 404, 'not-found');
  const method = manage ? 'POST' : 'GET';
  if (req.method !== method) {
    res.setHeader('Allow', method);
    return reject(res, 405, 'method-not-allowed');
  }
  if (file) {
    const [name, type] = file;
    const bytes = await readFile(new URL(`../public/${name}`, import.meta.url));
    res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
    return res.end(bytes);
  }
  if (!authorized(req.headersDistinct, session)) return reject(res, 403, 'invalid-session');

  // A slow upload can span a return to Home and the start of a fresh demo.
  const generation = runtime.generation;
  const body = manage ? await readObject(req, res) : undefined;
  if (manage && !body) return;
  if (manage && generation !== runtime.generation) return reject(res, 400, 'stale');
  let result;
  try {
    result = manage ? await runtime.manage(body) : await runtime.state();
  } catch (error) {
    const code = error?.publicCode;
    if (typeof code === 'string' && code.length <= 48 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(code)) {
      return reject(res, 400, code);
    }
    return reject(res, 500, 'internal-error');
  }
  json(res, 200, result);
}

export async function listen({ port, runtime }) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RangeError('invalid port');
  const session = Buffer.from(randomBytes(32).toString('base64url'));
  const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, (req, res) => {
    serve(req, res, base, session, runtime).catch(() => {
      if (res.headersSent) res.destroy();
      else reject(res, 500, 'internal-error');
    });
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const base = new URL(`http://127.0.0.1:${server.address().port}/`);
  return { server, url: `${base.href}#${session.toString()}` };
}
