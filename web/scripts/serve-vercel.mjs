#!/usr/bin/env node
/**
 * Serves web/dist the way Vercel will (docs/DEPLOYMENT.md § 4): the repository's vercel.json
 * `headers` and `rewrites` are applied as written, so the production build can be tested under
 * the real Content-Security-Policy and SPA fallback.
 *
 * One documented substitution, for LOCAL tests only (--local-supabase=<url>): the CSP's
 * `https://*.supabase.co` / `wss://*.supabase.co` sources are replaced by the local Supabase
 * origin (http/ws), and `upgrade-insecure-requests` is dropped (there is no TLS on 127.0.0.1).
 * --extra-connect=<origin> adds one origin to connect-src (the local mock monitoring server).
 * Nothing else in the policy changes.
 *
 * Usage: node scripts/serve-vercel.mjs [--port=4173] [--dist=dist] [--local-supabase=http://127.0.0.1:54321]
 *        [--extra-connect=http://127.0.0.1:9417]
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const config = JSON.parse(await readFile(resolve(here, '..', '..', 'vercel.json'), 'utf8'));
const arg = (name, fallback) =>
  process.argv
    .find((a) => a.startsWith(`--${name}=`))
    ?.split('=')
    .slice(1)
    .join('=') ?? fallback;
const port = Number(arg('port', '4173'));
const localSupabase = arg('local-supabase', '');
const extraConnect = arg('extra-connect', '');
const root = resolve(here, '..', arg('dist', 'dist'));

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * Vercel source pattern → RegExp. Dots outside parenthesised groups are literal; groups such as
 * "(.*)", "(a|b)" or "((?!assets/).*)" are kept as regular expressions (path-to-regexp style).
 */
function pattern(source) {
  let out = '';
  let depth = 0;
  for (const ch of source) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    out += ch === '.' && depth === 0 ? '\\.' : ch;
  }
  return new RegExp(`^${out}$`);
}

function localCsp(value) {
  let out = value;
  if (localSupabase) {
    const http = new URL(localSupabase).origin;
    const ws = http.replace(/^http/, 'ws');
    out = out
      .replaceAll('https://*.supabase.co', http)
      .replaceAll('wss://*.supabase.co', ws)
      .replace(/;\s*upgrade-insecure-requests/, '');
  }
  if (extraConnect)
    out = out.replace('connect-src ', `connect-src ${new URL(extraConnect).origin} `);
  return out;
}

async function fileFor(pathname) {
  const p = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '');
  const full = join(root, p);
  if (!full.startsWith(root)) return null;
  try {
    const s = await stat(full);
    return s.isFile() ? full : null;
  } catch {
    return null;
  }
}

createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? '/', 'http://x');
  let file = await fileFor(pathname);
  if (!file) {
    for (const r of config.rewrites ?? []) {
      if (pattern(r.source).test(pathname)) {
        file = await fileFor(r.destination);
        break;
      }
    }
  }
  for (const rule of config.headers ?? []) {
    if (!pattern(rule.source).test(pathname)) continue;
    for (const h of rule.headers) {
      res.setHeader(h.key, h.key === 'Content-Security-Policy' ? localCsp(h.value) : h.value);
    }
  }
  if (!file) {
    res.statusCode = 404;
    res.end('Not found');
    return;
  }
  res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
  res.end(await readFile(file));
}).listen(port, '127.0.0.1', () => {
  console.log(`serve-vercel: http://127.0.0.1:${port} (dist=${root})`);
});
