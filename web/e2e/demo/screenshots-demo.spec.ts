import path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { localSql } from '../helpers';

/**
 * Phase 06.1 screenshots of the REAL demo build with the fictional demo data
 * (docs/screenshots/phase-06.1/). Opt-in:
 *
 *   CAPTURE_SCREENSHOTS=1 npx playwright test -c playwright.demo.config.ts screenshots-demo
 */
test.skip(!process.env.CAPTURE_SCREENSHOTS, 'set CAPTURE_SCREENSHOTS=1 to capture');

const OUT = path.resolve(import.meta.dirname, '../../../docs/screenshots/phase-06.1');
const DESKTOP = { width: 1280, height: 800 };
const IPAD = { width: 820, height: 1180 };
const PHONE = { width: 390, height: 844 };

type Role = 'admin' | 'supervisor' | 'coordinator';

async function open(browser: Browser, viewport: { width: number; height: number }, role?: Role) {
  const context = await browser.newContext({
    locale: 'pt-BR',
    deviceScaleFactor: 2,
    viewport,
    ...(viewport.width < 600 ? { isMobile: true, hasTouch: true } : {}),
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    // Headless browsers report "denied"; keep the bell in its neutral state.
    Object.defineProperty(Notification, 'permission', { get: () => 'default' });
  });
  if (role) {
    await page.goto('/demo');
    await page.getByTestId(`demo-enter-${role}`).click();
    await expect(page.getByTestId('role-badge')).toBeVisible();
    const later = page.getByTestId('push-prompt-later');
    if (await later.count()) await later.click();
  }
  return page;
}

async function shot(page: Page, name: string, fullPage = false) {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  const file = path.join(OUT, `${name}.png`);
  if (!fullPage) {
    await page.waitForTimeout(250);
    await page.screenshot({ path: file, animations: 'disabled' });
    return;
  }
  // Grow the viewport to the page height so fixed/sticky parts (sidebar) render full length.
  const original = page.viewportSize()!;
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: original.width, height: Math.max(height, original.height) });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await page.screenshot({ path: file, animations: 'disabled' });
  await page.setViewportSize(original);
}

function condoId(name: string) {
  return localSql(`select id from public.condominiums where name = '${name}'`);
}

function featuredId() {
  return localSql(`select o.id from public.occurrences o join public.manifestations m
    on m.id = o.manifestation_id where m.observation like 'Desde a semana passada%' limit 1`);
}

test.beforeAll(() => {
  localSql(
    "update public.profiles set preferred_locale = 'pt-BR' where email like '%@demo.zap.test'",
  );
  localSql('delete from private.public_submission_attempts');
});

test('01 role selection', async ({ browser }) => {
  const page = await open(browser, DESKTOP);
  await page.goto('/demo');
  await shot(page, '01-demo-role-selection', true);
  await page.context().close();
});

test('02–04 role interfaces', async ({ browser }) => {
  const admin = await open(browser, DESKTOP, 'admin');
  await admin.goto('/admin/condominiums');
  await shot(admin, '02-adm-interface');
  await admin.context().close();

  const sup = await open(browser, DESKTOP, 'supervisor');
  await sup.goto('/app/occurrences');
  await expect(sup.getByTestId('occ-condo-card').first()).toBeVisible();
  await shot(sup, '03-encarregado-interface');
  await sup.context().close();

  const coord = await open(browser, DESKTOP, 'coordinator');
  await coord.goto('/app/occurrences');
  await expect(
    coord.getByTestId('occ-condo-card').filter({ hasText: 'Residencial Jardim Botânico (DEMO)' }),
  ).toHaveCount(1);
  await shot(coord, '04-coordinator-interface');
  await coord.context().close();
});

test('05 dashboard, 06 condominium navigation, 07 list, 08 detail, 09 notifications', async ({
  browser,
}) => {
  const page = await open(browser, DESKTOP, 'admin');
  await page.goto('/admin/dashboard');
  await expect(page.getByTestId('dash-totals').locator('.dash-tile')).toHaveCount(3);
  await shot(page, '05-dashboard-three-indicators');

  await page.goto(`/admin/condominiums/${condoId('Residencial Jardim Botânico (DEMO)')}`);
  await expect(
    page.getByRole('heading', { name: 'Residencial Jardim Botânico (DEMO)' }),
  ).toBeVisible();
  await shot(page, '06-condominium-navigation', true);

  await page.goto(`/admin/occurrences/c/${condoId('Residencial Jardim Botânico (DEMO)')}`);
  await page.getByTestId('occ-filter-open').click();
  await expect(page.getByTestId('occ-card').first()).toBeVisible();
  await shot(page, '07-occurrence-list');

  await page.goto(`/admin/occurrences/${featuredId()}`);
  await expect(page.getByTestId('occ-head')).toBeVisible();
  await shot(page, '08-occurrence-detail', true);
  await page.context().close();

  const sup = await open(browser, DESKTOP, 'supervisor');
  await sup.getByTestId('notification-bell').click();
  await expect(sup.getByTestId('notification-item').first()).toBeVisible();
  await shot(sup, '09-notification-centre');
  await sup.context().close();
});

test('10–11 public form and confirmation', async ({ browser }) => {
  const page = await open(browser, PHONE);
  const token = localSql(`select q.public_token from public.qr_codes q
    join public.environments e on e.id = q.environment_id
    join public.condominiums c on c.id = e.condominium_id
    where c.name = 'Condomínio Vila Serena (DEMO)' and e.name = 'Playground'`);
  await page.goto(`/q/${token}`);
  await expect(page.getByTestId('pf-category')).toHaveCount(4);
  await shot(page, '10-public-form', true);
  await page.getByText('SOLICITAR ATENÇÃO NA ZELADORIA').click();
  await page
    .getByTestId('pf-observation')
    .fill('Escorregador do playground com um parafuso solto (demonstração).');
  await page.getByTestId('pf-submit').click();
  await expect(page.getByTestId('pf-success')).toBeVisible();
  await shot(page, '11-public-form-confirmation');
  await page.context().close();
  localSql('delete from private.public_submission_attempts');
});

test('12 tablet (iPad) and 13 mobile layouts', async ({ browser }) => {
  const ipad = await open(browser, IPAD, 'coordinator');
  await ipad.goto('/app/dashboard');
  await expect(ipad.getByTestId('dash-totals').locator('.dash-tile')).toHaveCount(3);
  await shot(ipad, '12-ipad-dashboard');
  await ipad.goto(`/app/occurrences/${featuredId()}`);
  await expect(ipad.getByTestId('occ-head')).toBeVisible();
  await shot(ipad, '12b-ipad-occurrence-detail');
  await ipad.context().close();

  const phone = await open(browser, PHONE, 'supervisor');
  await phone.goto(`/app/occurrences/c/${condoId('Residencial Jardim Botânico (DEMO)')}`);
  await expect(phone.getByTestId('occ-card').first()).toBeVisible();
  await shot(phone, '13-mobile-occurrence-list');
  await phone.goto('/demo');
  await shot(phone, '13b-mobile-role-selection', true);
  await phone.context().close();
});
