import { createServer, type Server } from 'node:http';

/**
 * A local stand-in for a Sentry-compatible ingest server (docs/MONITORING.md § Local
 * verification). Listens on 0.0.0.0:9417 so both the browser (127.0.0.1) and the Edge
 * Runtime container (Docker gateway 172.18.0.1) reach it; records every envelope.
 */
export interface Received {
  path: string;
  query: URLSearchParams;
  header: Record<string, unknown>;
  event: Record<string, unknown>;
}

export async function startIngest(port = 9417) {
  const received: Received[] = [];
  const server: Server = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Headers', '*');
      res.end();
      return;
    }
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const [h, , e] = body.split('\n');
      try {
        received.push({
          path: url.pathname,
          query: url.searchParams,
          header: JSON.parse(h ?? '{}') as Record<string, unknown>,
          event: JSON.parse(e ?? '{}') as Record<string, unknown>,
        });
      } catch {
        /* malformed: not recorded, the test will notice */
      }
      res.setHeader('Content-Type', 'application/json');
      res.end('{"id":"ok"}');
    });
  });
  await new Promise<void>((r) => server.listen(port, '0.0.0.0', r));
  return {
    received,
    async waitFor(pred: (r: Received) => boolean, timeoutMs = 15_000): Promise<Received> {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) {
        const hit = received.find(pred);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 200));
      }
      throw new Error(`no matching monitoring event; received ${received.length}`);
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
