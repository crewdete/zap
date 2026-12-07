import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { startIngest } from './monitoringMock';

/**
 * Edge Function monitoring and the availability probe (docs/MONITORING.md), against a local
 * mock ingest server (SENTRY_DSN=http://e2e@172.18.0.1:9417/42 in supabase/.env). This proves
 * the code path end to end locally; it does NOT prove delivery to a real hosted account.
 */
const API = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const REST = 'supabase_rest_zap-pro-connect';

test('health is public and minimal; a database outage gives 503 and an Edge failure event', async () => {
  const ingest = await startIngest();
  try {
    const ok = await fetch(`${API}/functions/v1/health`);
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['release', 'status', 'time']);
    expect(body.status).toBe('ok');
    expect((await fetch(`${API}/functions/v1/health`, { method: 'POST' })).status).toBe(405);

    execFileSync('docker', ['stop', REST]);
    try {
      const down = await fetch(`${API}/functions/v1/health?probe=user@example.com`);
      expect(down.status).toBe(503);
      expect(await down.json()).toMatchObject({
        status: 'degraded',
        error: 'database_unavailable',
      });
    } finally {
      execFileSync('docker', ['start', REST]);
    }

    const hit = await ingest.waitFor(
      (r) => (r.event.tags as Record<string, string>)?.function === 'health',
    );
    expect(hit.path).toBe('/api/42/envelope/');
    expect(hit.query.get('sentry_key')).toBe('e2e');
    expect(hit.event).toMatchObject({
      level: 'error',
      platform: 'javascript',
      release: expect.any(String),
      environment: expect.any(String),
      tags: { function: 'health', method: 'GET', status: '503', code: 'database_unavailable' },
    });
    expect(hit.event.release).not.toBe('unknown');
    const text = JSON.stringify(hit.event);
    expect(text).not.toContain('user@example.com'); // query string dropped
    expect(text).not.toContain('probe=');
    expect(hit.event).not.toHaveProperty('user');
  } finally {
    await ingest.close();
    // PostgREST back before the next test.
    for (let i = 0; i < 30; i++) {
      if ((await fetch(`${API}/functions/v1/health`)).status === 200) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
});
