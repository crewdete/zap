import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { devices, expect, test, type Page } from '@playwright/test';
import { loginAndWait, serviceClient } from './helpers';

/**
 * Responsive layout under DEVICE EMULATION (Chromium with each device's viewport, scale
 * factor, touch and user agent). This is not a real-device test: Safari/WebKit rendering,
 * real cameras, keyboards and push on phones are real-device items (docs/DEPLOYMENT.md § 4).
 *
 * For each device: no horizontal overflow and the main controls reachable on the screens a
 * phone user meets (public form, sign-in, occurrence list and detail, admin screens).
 */
const OUT = path.resolve(process.cwd(), '..', 'docs', 'screenshots', 'phase-10');
const capture = !!process.env.CAPTURE_SCREENSHOTS;
if (capture) mkdirSync(OUT, { recursive: true });

// Chromium only (WebKit is not installed in CI): keep viewport/UA/touch, drop the engine.
function emulate(name: string) {
  const rest: Partial<(typeof devices)[string]> = { ...devices[name]! };
  delete rest.defaultBrowserType;
  return rest;
}

const DEVICES = [
  ['iPhone SE', 'iphone-se'],
  ['iPhone 13', 'iphone-13'],
  ['Pixel 7', 'pixel-7'],
  ['Galaxy S9+', 'galaxy-s9'],
  ['iPad Mini', 'ipad-mini'],
] as const;

async function noHorizontalOverflow(page: Page, where: string) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, `horizontal overflow on ${where}`).toBeLessThanOrEqual(client + 1);
}

async function openPublicToken(): Promise<string> {
  const { data } = await serviceClient()
    .from('qr_codes')
    .select('public_token')
    .eq('is_active', true)
    .limit(200);
  for (const row of data ?? []) {
    const { data: ok } = await serviceClient().rpc('public_form_resolve', {
      p_token: row.public_token,
    });
    if (ok) return row.public_token as string;
  }
  throw new Error('no open public form');
}

for (const [device, slug] of DEVICES) {
  test.describe(`${device} (emulated)`, () => {
    test.use(emulate(device));

    test('public form and sign-in fit the screen', async ({ page }) => {
      const token = await openPublicToken();
      await page.goto(`/q/${token}`);
      await expect(page.getByRole('button', { name: /enviar|send/i }).first()).toBeVisible();
      await noHorizontalOverflow(page, 'public form');
      if (capture)
        await page.screenshot({ path: path.join(OUT, `mobile-${slug}-public-form.png`) });

      await page.goto('/login');
      await expect(page.getByRole('button', { name: /entrar/i })).toBeVisible();
      await noHorizontalOverflow(page, 'login');
    });

    test('supervisor occurrence list and detail fit the screen', async ({ page }) => {
      await loginAndWait(page, 'supervisor');
      await page.goto('/app/occurrences');
      await page.waitForLoadState('networkidle');
      await noHorizontalOverflow(page, 'occurrence list');
      if (capture)
        await page.screenshot({ path: path.join(OUT, `mobile-${slug}-occurrences.png`) });
      const first = page.locator('a[href*="/occurrences/"]').first();
      if (await first.count()) {
        await first.click();
        await page.waitForLoadState('networkidle');
        await noHorizontalOverflow(page, 'occurrence detail');
      }
      await expect(page.getByTestId('account-menu')).toBeVisible();
    });

    test('admin screens fit the screen', async ({ page }) => {
      await loginAndWait(page, 'admin');
      for (const route of [
        '/admin/dashboard',
        '/admin/occurrences',
        '/admin/qr-codes',
        '/admin/team',
      ]) {
        await page.goto(route);
        await page.waitForLoadState('networkidle');
        await noHorizontalOverflow(page, route);
      }
      if (capture) await page.screenshot({ path: path.join(OUT, `mobile-${slug}-admin-team.png`) });
      await expect(page.getByTestId('account-menu')).toBeVisible();
    });
  });
}
