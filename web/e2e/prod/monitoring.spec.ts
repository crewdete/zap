import { expect, test } from '@playwright/test';
import { serviceClient } from '../helpers';
import { startIngest, type Received } from '../monitoringMock';

/**
 * Frontend monitoring in the production build (docs/MONITORING.md): uncaught errors and
 * unhandled rejections reach the (mock) ingest server under the real CSP, tagged with the
 * build's release and environment, without personal data, auth secrets or the QR token.
 * Local proof only: delivery to a real hosted account is verified separately.
 */
const BASE = 'http://127.0.0.1:4173';

test('errors and unhandled rejections are reported with release/env and no PII', async ({
  page,
  request,
}) => {
  const ingest = await startIngest();
  try {
    const info = (await (await request.get(`${BASE}/version.json`)).json()) as Record<
      string,
      string
    >;
    const { data: qr } = await serviceClient()
      .from('qr_codes')
      .select('public_token')
      .eq('is_active', true)
      .limit(1)
      .single();
    const token = qr!.public_token as string;
    await page.goto(
      `${BASE}/q/${token}?ref=ana@zap.test#access_token=eyJhbGciOiJIUzI1NiJ9.eyJ4IjoxfQ.sig`,
    );
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => {
      setTimeout(() => {
        throw new Error('zpc-probe uncaught for maria@zap.test');
      });
      void Promise.reject(new Error('zpc-probe rejection Bearer abc.def.ghi'));
    });

    const isProbe = (kind: string) => (r: Received) =>
      JSON.stringify(r.event).includes(`zpc-probe ${kind}`);
    const uncaught = await ingest.waitFor(isProbe('uncaught'));
    const rejection = await ingest.waitFor(isProbe('rejection'));

    for (const hit of [uncaught, rejection]) {
      expect(hit.path).toBe('/api/42/envelope/');
      expect(hit.event).toMatchObject({
        release: info.release,
        environment: 'e2e-production',
        platform: 'javascript',
        request: { url: `${BASE}/q/[token]` },
        tags: { surface: 'public-form' },
      });
      const text = JSON.stringify(hit);
      for (const secret of [
        token,
        'maria@zap.test',
        'ana@zap.test',
        'eyJ',
        'abc.def.ghi',
        'access_token',
      ])
        expect(text, secret).not.toContain(secret);
      expect(hit.event).not.toHaveProperty('user');
    }
    expect((uncaught.event.tags as Record<string, string>).mechanism).toBe('onerror');
    expect((rejection.event.tags as Record<string, string>).mechanism).toBe('unhandledrejection');
  } finally {
    await ingest.close();
  }
});
