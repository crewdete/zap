import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { loginAndWait, serviceClient } from './helpers';

/**
 * Dark mode (docs/DESIGN_SYSTEM.md § Dark mode): System (default) / Light / Dark, device
 * preference in localStorage, applied before the first render; the printable QR label stays
 * black on white in every theme. With CAPTURE_SCREENSHOTS=1 it also saves the three modes.
 */
const OUT = path.resolve(process.cwd(), '..', 'docs', 'screenshots', 'phase-10');
const capture = !!process.env.CAPTURE_SCREENSHOTS;
if (capture) mkdirSync(OUT, { recursive: true });

const LIGHT_BG = 'rgb(250, 250, 247)';
const DARK_BG = 'rgb(18, 18, 17)';
const bodyBg = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const dataTheme = (page: Page) =>
  page.evaluate(() => document.documentElement.getAttribute('data-theme'));

async function shot(page: Page, name: string) {
  if (capture) await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false });
}

async function openQr(page: Page) {
  const { data } = await serviceClient()
    .from('qr_codes')
    .select('id')
    .eq('is_active', true)
    .limit(1)
    .single();
  await page.goto(`/admin/qr-codes/${data!.id}`);
  await expect(page.getByTestId('qr-label').locator('svg')).toBeVisible();
}

test('System is the default and follows the operating system', async ({ browser }) => {
  for (const [scheme, bg] of [
    ['light', LIGHT_BG],
    ['dark', DARK_BG],
  ] as const) {
    const ctx = await browser.newContext({ colorScheme: scheme });
    const page = await ctx.newPage();
    await page.goto('/login');
    await expect(page.locator('#username')).toBeVisible();
    expect(await dataTheme(page)).toBeNull();
    expect(await bodyBg(page)).toBe(bg);
    await shot(page, `theme-system-${scheme}-login`);
    if (scheme === 'light') {
      // Signed out: the stand-alone button.
      await page.getByTestId('theme-selector').click();
      await page.getByTestId('theme-dark').click();
      expect(await bodyBg(page)).toBe(DARK_BG);
    }
    await ctx.close();
  }
});

test('Light and Dark override the system, persist across reloads, System restores it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ colorScheme: 'light' });
  const page = await ctx.newPage();
  await loginAndWait(page, 'admin');

  // Signed in, the choice is in the account menu.
  await expect(page.getByTestId('theme-selector')).toHaveCount(0);
  await page.getByTestId('account-menu').click();
  await expect(page.getByTestId('theme-system')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('theme-dark').click();
  expect(await dataTheme(page)).toBe('dark');
  expect(await bodyBg(page)).toBe(DARK_BG);
  await page.reload();
  await expect(page.getByTestId('account-menu')).toBeVisible();
  expect(await dataTheme(page)).toBe('dark');
  expect(await page.evaluate(() => localStorage.getItem('zpc.theme'))).toBe('dark');

  // The printable label is not themed: white background, black modules.
  await openQr(page);
  const label = page.getByTestId('qr-label').locator('svg');
  await expect(label.locator('path[fill="#000000"]')).toHaveCount(1);
  await expect(label.locator('rect[fill="#FFFFFF"]').first()).toBeAttached();
  expect(await label.innerHTML()).not.toContain('Gradient');

  await page.getByTestId('account-menu').click();
  await page.getByTestId('theme-light').click();
  expect(await bodyBg(page)).toBe(LIGHT_BG);

  await page.getByTestId('theme-system').click();
  expect(await dataTheme(page)).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('zpc.theme'))).toBeNull();
  expect(await bodyBg(page)).toBe(LIGHT_BG);
  await ctx.close();
});

test('screenshots of the main screens in Light, Dark and System', async ({ browser }) => {
  test.skip(!capture, 'set CAPTURE_SCREENSHOTS=1 to capture');
  const { data: qr } = await serviceClient()
    .from('qr_codes')
    .select('public_token')
    .eq('is_active', true)
    .limit(200);
  let token = '';
  for (const row of qr ?? []) {
    const { data } = await serviceClient().rpc('public_form_resolve', {
      p_token: row.public_token,
    });
    if (data) {
      token = row.public_token as string;
      break;
    }
  }
  for (const mode of ['light', 'dark', 'system'] as const) {
    const ctx = await browser.newContext({
      colorScheme: mode === 'system' ? 'dark' : 'light',
      viewport: { width: 1280, height: 800 },
    });
    const page = await ctx.newPage();
    if (mode !== 'system')
      await page.addInitScript((m) => localStorage.setItem('zpc.theme', m), mode);
    const tag = mode === 'system' ? 'system-dark-os' : mode;
    await loginAndWait(page, 'admin');
    await shot(page, `theme-${tag}-home`);
    for (const [p, name] of [
      ['/admin/dashboard', 'dashboard'],
      ['/admin/occurrences', 'occurrences'],
      ['/admin/condominiums', 'condominiums'],
    ] as const) {
      await page.goto(p);
      await expect(page.getByTestId('account-menu')).toBeVisible();
      await page.waitForLoadState('networkidle');
      await shot(page, `theme-${tag}-${name}`);
    }
    await openQr(page);
    await shot(page, `theme-${tag}-qr-label`);
    const mobile = await browser.newContext({
      colorScheme: mode === 'system' ? 'dark' : 'light',
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const m = await mobile.newPage();
    if (mode !== 'system') await m.addInitScript((v) => localStorage.setItem('zpc.theme', v), mode);
    await m.goto(`/q/${token}`);
    await expect(m.getByTestId('pf-submit')).toBeVisible();
    await shot(m, `theme-${tag}-public-form-mobile`);
    await mobile.close();
    await ctx.close();
  }
});
