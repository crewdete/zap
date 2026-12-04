import path from 'node:path';
import { devices, expect, test, type Page } from '@playwright/test';
import { loginAndWait, serviceClient, user } from './helpers';

/**
 * Real screenshots for the Phase 02 visual review (docs/DEVELOPMENT_ROADMAP.md, visual review
 * workflow). Captured from the running app against the local Supabase stack — no mocks.
 * Opt-in so routine E2E runs do not rewrite committed images:
 *   CAPTURE_SCREENSHOTS=1 npx playwright test e2e/screenshots.spec.ts
 */
test.skip(!process.env.CAPTURE_SCREENSHOTS, 'set CAPTURE_SCREENSHOTS=1 to capture');

const OUT = path.resolve(process.cwd(), '..', 'docs', 'screenshots', 'phase-02');

async function shot(page: Page, name: string, fullPage = false) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage, animations: 'disabled' });
}

async function homeReady(page: Page, key: string) {
  await loginAndWait(page, key);
  await expect(page.getByTestId('condominium-count')).toBeVisible();
}

test.describe('desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });

  test('01 login', async ({ page }) => {
    await page.goto('/login');
    await shot(page, '01-login-desktop');
  });

  test('03 password recovery', async ({ page }) => {
    await page.goto('/forgot-password');
    await shot(page, '03-password-recovery');
    await page.locator('#email').fill('alguem@exemplo.com');
    await page.getByRole('button', { name: 'Enviar link' }).click();
    await expect(page.getByText('Verifique seu e-mail')).toBeVisible();
    await shot(page, '03b-password-recovery-sent');
  });

  test('03c reset link invalid', async ({ page }) => {
    await page.goto('/reset-password');
    await shot(page, '03c-reset-link-invalid');
  });

  test('04 admin shell', async ({ page }) => {
    await homeReady(page, 'admin');
    await shot(page, '04-admin-shell-desktop');
    await page.getByTestId('account-menu').click();
    await shot(page, '04b-admin-account-menu');
  });

  test('06 supervisor shell', async ({ page }) => {
    await homeReady(page, 'supervisor');
    await shot(page, '06-supervisor-shell');
    await page.goto('/admin');
    await expect(page.getByTestId('access-denied')).toBeVisible();
    await shot(page, '06b-supervisor-access-denied');
  });

  test('07 coordinator shells', async ({ page }) => {
    await homeReady(page, 'generalCoordinator');
    await shot(page, '07-coordinator-general-shell');
    await page.getByTestId('account-menu').click();
    await page.getByRole('menuitem', { name: 'Sair' }).click();
    await homeReady(page, 'assignedCoordinator');
    await shot(page, '07b-coordinator-assigned-shell');
  });

  test('08–10 language selector, English, Spanish', async ({ page }) => {
    const svc = serviceClient();
    try {
      await homeReady(page, 'admin');
      await page.getByTestId('language-selector').click();
      await expect(page.getByRole('menuitemradio')).toHaveCount(3);
      await shot(page, '08-language-selector');

      await page.getByRole('menuitemradio', { name: /English/ }).click();
      await expect(page.getByRole('heading', { name: 'Hello, Ana' })).toBeVisible();
      await page.getByTestId('account-menu').click();
      await shot(page, '09-admin-shell-english');

      await page.keyboard.press('Escape');
      await page.getByTestId('language-selector').click();
      await page.getByRole('menuitemradio', { name: /Español/ }).click();
      await expect(page.getByRole('heading', { name: 'Hola, Ana' })).toBeVisible();
      await shot(page, '10-admin-shell-spanish');
    } finally {
      await svc
        .from('profiles')
        .update({ preferred_locale: 'pt-BR' })
        .eq('email', user('admin').email);
    }
  });
});

test.describe('mobile', () => {
  // Chromium is the only project; drop the descriptor's browser type so it can be used per group.
  const pixel = { ...devices['Pixel 7'] } as Partial<(typeof devices)['Pixel 7']>;
  delete pixel.defaultBrowserType;
  test.use(pixel);

  test('02 login', async ({ page }) => {
    await page.goto('/login');
    await shot(page, '02-login-mobile');
  });

  test('05 admin shell', async ({ page }) => {
    await homeReady(page, 'admin');
    await shot(page, '05-admin-shell-mobile');
    await page.getByRole('button', { name: 'Abrir menu' }).click();
    await expect(page.getByRole('navigation', { name: 'Navegação principal' })).toBeVisible();
    await page.waitForTimeout(300); // drawer transition
    await shot(page, '05b-admin-shell-mobile-drawer');
  });

  test('06c supervisor shell (Spanish, mobile)', async ({ page }) => {
    const svc = serviceClient();
    await svc
      .from('profiles')
      .update({ preferred_locale: 'es' })
      .eq('email', user('supervisor').email);
    try {
      await homeReady(page, 'supervisor');
      await expect(page.getByRole('heading', { name: 'Hola, Eduardo' })).toBeVisible();
      await shot(page, '06c-supervisor-shell-mobile-spanish', true);
    } finally {
      await svc
        .from('profiles')
        .update({ preferred_locale: 'pt-BR' })
        .eq('email', user('supervisor').email);
    }
  });
});
