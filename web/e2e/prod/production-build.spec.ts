import { expect, test, type Page } from '@playwright/test';
import { E2E_PASSWORD } from '../fixtures.mjs';
import { serviceClient, user } from '../helpers';

/**
 * Production build under the real vercel.json headers (playwright.prod.config.ts).
 * Every page load collects Content-Security-Policy violations; a single one fails the test.
 */
const WITH_QR = 'http://127.0.0.1:4173';
const NO_QR = 'http://127.0.0.1:4174';

async function trackCsp(page: Page): Promise<string[]> {
  const violations: string[] = [];
  await page.exposeFunction('__zpcCsp', (v: string) => violations.push(v));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as unknown as { __zpcCsp: (v: string) => void }).__zpcCsp(
        `${e.violatedDirective} ${e.blockedURI}`,
      );
    });
  });
  page.on('console', (m) => {
    if (m.type() === 'error' && /Content Security Policy/i.test(m.text()))
      violations.push(m.text());
  });
  return violations;
}

async function signInAdmin(page: Page, base: string) {
  await page.goto(`${base}/login`);
  await page.locator('#username').fill(user('admin').username);
  await page.locator('#password').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByTestId('role-badge')).toBeVisible();
}

test('security headers, SPA fallback, caching and version.json', async ({ request }) => {
  for (const path of ['/', '/admin/condominiums', '/q/AAAAAAAAAAAAAAAAAAAAAA']) {
    const res = await request.get(`${WITH_QR}${path}`);
    expect(res.status(), path).toBe(200);
    expect(res.headers()['content-type']).toContain('text/html');
    expect(await res.text()).toContain('<div id="root"></div>');
    const h = res.headers();
    const csp = h['content-security-policy'] ?? '';
    for (const d of [
      "default-src 'self'",
      "script-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ]) {
      expect(csp, d).toContain(d);
    }
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(h['strict-transport-security']).toBe('max-age=63072000; includeSubDomains');
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(h['permissions-policy']).toContain('geolocation=()');
    expect(h['cross-origin-opener-policy']).toBe('same-origin');
  }
  const version = await request.get(`${WITH_QR}/version.json`);
  expect(version.headers()['cache-control']).toBe('no-cache');
  const info = (await version.json()) as Record<string, string>;
  expect(info.version).toMatch(/^\d+\.\d+\.\d+$/);
  expect(info.commit).toMatch(/^[0-9a-f]{7,40}$|^unknown$/);
  expect(info.release).toBe(`${info.version}+${info.commit.slice(0, 12)}`);
  expect(info.environment).toBe('e2e-production');
  const sw = await request.get(`${WITH_QR}/sw.js`);
  expect(sw.headers()['cache-control']).toBe('no-cache');
  const html = await (await request.get(`${WITH_QR}/`)).text();
  const asset = /\/assets\/[^"]+\.js/.exec(html)![0];
  expect((await request.get(`${WITH_QR}${asset}`)).headers()['cache-control']).toBe(
    'public, max-age=31536000, immutable',
  );
  // A missing asset is a 404, never index.html cached as immutable.
  expect((await request.get(`${WITH_QR}/assets/missing-${Date.now()}.js`)).status()).toBe(404);
});

test('the app works under the CSP: sign-in, admin pages, realtime, QR label (no violations)', async ({
  page,
}) => {
  const violations = await trackCsp(page);
  await signInAdmin(page, WITH_QR);
  for (const path of [
    '/admin',
    '/admin/condominiums',
    '/admin/team',
    '/admin/occurrences',
    '/admin/dashboard',
  ]) {
    await page.goto(`${WITH_QR}${path}`);
    await expect(page.getByTestId('account-menu')).toBeVisible();
    await expect(page.locator('.page, main').first()).toBeVisible();
  }
  // A QR detail: a Vercel production build with no explicit base uses the official URL
  // (config/officialUrl.ts) → label without the TEST band, URL on the official host.
  const { data: qr } = await serviceClient()
    .from('qr_codes')
    .select('id, public_token')
    .eq('is_active', true)
    .limit(1)
    .single();
  // QR Code list of a production build: no "test environment" warning.
  await page.goto(`${WITH_QR}/admin/qr-codes`);
  await expect(page.getByRole('heading', { name: 'QR Codes', level: 1 })).toBeVisible();
  await expect(page.getByTestId('test-environment-note')).toHaveCount(0);
  await page.goto(`${WITH_QR}/admin/qr-codes/${qr!.id}`);
  await expect(page.getByTestId('test-environment-note')).toHaveCount(0);
  await expect(page.getByTestId('qr-url')).toHaveText(
    `https://zappro-beige.vercel.app/q/${qr!.public_token}`,
  );
  await expect(page.getByTestId('qr-label').locator('svg')).toBeVisible();
  await expect(page.getByTestId('qr-label')).not.toContainText('TESTE');
  await expect(page.getByTestId('qr-base-error')).toHaveCount(0);
  // Version shown in the account menu.
  await page.getByTestId('account-menu').click();
  await expect(page.getByTestId('app-version')).toContainText(/\d+\.\d+\.\d+/);
  // Public form under the CSP, on a QR whose place is open (earlier suites deactivate some).
  const { data: open } = await serviceClient()
    .from('qr_codes')
    .select('public_token')
    .eq('is_active', true)
    .limit(200);
  let token = '';
  for (const row of open ?? []) {
    const { data } = await serviceClient().rpc('public_form_resolve', {
      p_token: row.public_token,
    });
    if (data) {
      token = row.public_token as string;
      break;
    }
  }
  expect(token).not.toBe('');
  await page.goto(`${WITH_QR}/q/${token}`);
  await expect(page.getByTestId('pf-submit')).toBeVisible();
  expect(violations).toEqual([]);
});

test('without a permanent public base URL the QR label and URL are blocked with a clear error', async ({
  page,
}) => {
  const violations = await trackCsp(page);
  await signInAdmin(page, NO_QR);
  const { data: qr } = await serviceClient()
    .from('qr_codes')
    .select('id')
    .eq('is_active', true)
    .limit(1)
    .single();
  // Not a production QR build: the list keeps the "test environment" warning.
  await page.goto(`${NO_QR}/admin/qr-codes`);
  await expect(page.getByTestId('test-environment-note')).toHaveText(
    'Ambiente de teste — não usar em condomínios reais',
  );
  await page.goto(`${NO_QR}/admin/qr-codes/${qr!.id}`);
  await expect(page.getByTestId('qr-base-error')).toContainText('Geração de QR Code bloqueada');
  await expect(page.getByTestId('qr-base-error')).toContainText('VITE_PUBLIC_FORM_BASE_URL');
  await expect(page.getByTestId('qr-label')).toHaveCount(0);
  await expect(page.getByTestId('qr-url')).toHaveCount(0);
  await expect(page.getByTestId('qr-token')).toBeVisible(); // details stay readable
  expect(violations).toEqual([]);
});
