import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { resetPublicFormLimits, serviceClient } from './helpers';
import {
  condominiumWithQr,
  createStaff,
  loginAs,
  RUN,
  submitManifestation,
  type Staff,
} from './phase05helpers';

/**
 * Real screenshots for the Phase 05 review, captured from the running app against the local
 * Supabase stack (Realtime, Storage, Edge Functions). TEST DATA only ("Condomínio Teste …",
 * @zap.test e-mails). Each screen is captured on desktop (1280×800) and mobile (390×844).
 * Opt-in:  CAPTURE_SCREENSHOTS=1 npx playwright test e2e/screenshots-phase05.spec.ts
 */
test.skip(!process.env.CAPTURE_SCREENSHOTS, 'set CAPTURE_SCREENSHOTS=1 to capture');
test.setTimeout(300_000);

const OUT = path.resolve(process.cwd(), '..', 'docs', 'screenshots', 'phase-05');
const ASSETS = path.resolve(process.cwd(), 'e2e', 'assets');
mkdirSync(OUT, { recursive: true });

const DEVICES = {
  desktop: { viewport: { width: 1280, height: 800 } },
  mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
} as const;
type Device = keyof typeof DEVICES;

async function open(browser: Browser, device: Device, staff: Staff, permission = false) {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    locale: 'pt-BR',
    deviceScaleFactor: 1,
    ...DEVICES[device],
    ...(permission ? { permissions: ['notifications'] } : {}),
  });
  const page = await context.newPage();
  // Headless browsers start with Notification.permission = "denied"; show the undecided
  // state so the app's own opt-in card is visible, as on a real first login.
  if (!permission) {
    await page.addInitScript(() => {
      Object.defineProperty(Notification, 'permission', { get: () => 'default' });
    });
  }
  await loginAs(page, staff);
  return page;
}

async function shot(page: Page, name: string, device: Device, fullPage = false) {
  await page.evaluate(() => document.fonts.ready);
  const file = path.join(OUT, `${name}-${device}.png`);
  if (!fullPage) {
    await page.waitForTimeout(150);
    await page.screenshot({ path: file, animations: 'disabled' });
    return;
  }
  // Whole page: grow the viewport to the content height so sticky bars and the sidebar are
  // drawn where a user sees them (a scrolled full-page capture would misplace them).
  const original = page.viewportSize()!;
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: original.width, height: Math.max(height, original.height) });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
  await page.screenshot({ path: file, animations: 'disabled' });
  await page.setViewportSize(original);
}

async function confirm(page: Page, action: string, note?: string) {
  await page.getByTestId(`occ-action-${action}`).click();
  const dialog = page.getByTestId('occ-action-dialog');
  if (note) await dialog.locator('#occ-note').fill(note);
  await dialog.getByTestId('occ-action-confirm').click();
  await expect(dialog).toHaveCount(0);
}

async function withEvidence(
  page: Page,
  action: string,
  note: string,
  device: Device,
  name: string,
) {
  await page.getByTestId(`occ-action-${action}`).click();
  const dialog = page.getByTestId('occ-action-dialog');
  await dialog.locator('#occ-note').fill(note);
  await dialog.getByTestId('evidence-input').setInputFiles(path.join(ASSETS, 'photo.jpg'));
  await expect(dialog.getByTestId('evidence-item')).toHaveAttribute('data-status', 'done', {
    timeout: 20_000,
  });
  await shot(page, name, device);
  await dialog.getByTestId('occ-action-confirm').click();
  await expect(dialog).toHaveCount(0);
}

for (const device of Object.keys(DEVICES) as Device[]) {
  test(`phase 05 screens — ${device}`, async ({ browser }) => {
    const a = await condominiumWithQr(`Jardim ${device}`);
    const b = await condominiumWithQr(`Bela Vista ${device}`, 'Garagem');
    const enc = await createStaff(`enc${device}`, 'supervisor', 'assigned', [
      a.condo.id,
      b.condo.id,
    ]);
    const coord = await createStaff(`coord${device}`, 'coordinator', 'assigned', [
      a.condo.id,
      b.condo.id,
    ]);
    const photo = await readFile(path.join(ASSETS, 'photo.jpg'));
    const { occurrenceId } = await submitManifestation(a.token, {
      category: 'caretaking_attention',
      observation: 'Lâmpada queimada perto do elevador social.',
      files: [{ kind: 'photo', mime: 'image/jpeg', name: 'foto.jpg', bytes: photo }],
    });
    await submitManifestation(a.token, {
      category: 'cleaning_reinforcement',
      observation: 'Piso molhado na entrada.',
    });
    await submitManifestation(b.token, { category: 'improvement_suggestion', observation: null });

    // --- encarregado: notification centre, cards, list, detail
    const sup = await open(browser, device, enc);
    await expect(sup.getByTestId('push-prompt')).toBeVisible();
    await shot(sup, '01-encarregado-home-push-opt-in', device);
    await sup.getByTestId('push-prompt-later').click();
    await sup.getByTestId('notification-bell').click();
    await expect(sup.getByTestId('notification-item')).toHaveCount(3);
    await shot(sup, '02-notification-centre-unread', device);
    await sup.keyboard.press('Escape');
    await sup.goto('/app/occurrences');
    await expect(sup.getByTestId('occ-condo-card')).toHaveCount(2);
    await shot(sup, '03-encarregado-condominium-cards', device);
    await sup.getByTestId('occ-condo-card').filter({ hasText: a.condo.name }).click();
    await expect(sup.getByTestId('occ-card')).toHaveCount(2);
    await shot(sup, '04-encarregado-occurrence-list', device);
    await sup.goto(`/app/occurrences/${occurrenceId}`);
    await expect(sup.getByTestId('occ-action-assume')).toBeVisible();
    await shot(sup, '05-encarregado-detail-notified', device, true);
    await sup.getByTestId('occ-resident-media').getByTestId('media-open').click();
    await expect(sup.getByTestId('media-image')).toBeVisible();
    await shot(sup, '06-resident-attachment-viewer', device);
    await sup.getByTestId('media-viewer').getByRole('button', { name: 'Fechar' }).first().click();
    await sup.getByTestId('occ-action-assume').click();
    await shot(sup, '07-encarregado-assume-confirmation', device);
    await sup.getByTestId('occ-action-dialog').getByTestId('occ-action-confirm').click();
    await expect(sup.getByTestId('occ-waiting-ack')).toBeVisible();
    await shot(sup, '08-encarregado-waiting-for-ciente', device);

    // --- coordinator: cards, list, detail, CIENTE
    const co = await open(browser, device, coord);
    await co.getByTestId('push-prompt-later').click();
    await co.goto('/app/occurrences');
    await expect(co.getByTestId('occ-condo-card')).toHaveCount(2);
    await shot(co, '09-coordinator-condominium-cards', device);
    await co.getByTestId('occ-condo-card').filter({ hasText: a.condo.name }).click();
    await expect(co.getByTestId('occ-card')).toHaveCount(2);
    await shot(co, '10-coordinator-occurrence-list', device);
    await co.goto(`/app/occurrences/${occurrenceId}`);
    await expect(co.getByTestId('occ-action-acknowledge')).toBeVisible();
    await shot(co, '11-coordinator-detail', device, true);
    await co.getByTestId('occ-action-acknowledge').click();
    await co.getByTestId('occ-action-dialog').locator('#occ-note').fill('Ciente, pode executar.');
    await shot(co, '12-coordinator-ciente-dialog', device);
    await co.getByTestId('occ-action-dialog').getByTestId('occ-action-confirm').click();
    await expect(co.getByTestId('occ-flow-coordinator-current')).toHaveText('CIENTE');

    // --- encarregado: live update, execution, evidence
    await expect(sup.getByTestId('occ-action-start_execution')).toBeEnabled({ timeout: 15_000 });
    await confirm(sup, 'start_execution', 'Indo trocar a lâmpada.');
    await expect(sup.getByTestId('occ-flow-supervisor-current')).toHaveText('EXECUÇÃO');
    await shot(sup, '13-encarregado-execution', device, true);
    await withEvidence(
      sup,
      'add_evidence',
      'Troca em andamento.',
      device,
      '14-encarregado-evidence-upload',
    );

    // --- coordinator: monitoring, intervention
    await expect(co.getByTestId('occ-flow-supervisor-current')).toHaveText('EXECUÇÃO', {
      timeout: 15_000,
    });
    await confirm(co, 'monitor');
    await confirm(co, 'observe', 'Intervenção: verificar também o reator.');
    await expect(co.getByTestId('occ-history')).toContainText('Intervenção');
    await shot(co, '15-coordinator-monitoring-intervention', device, true);

    // --- encarregado: completion with evidence
    await withEvidence(
      sup,
      'complete',
      'Lâmpada e reator trocados.',
      device,
      '16-encarregado-completion-dialog',
    );
    await expect(sup.getByTestId('occ-flow-supervisor-current')).toHaveText('CONCLUÍDO');
    await shot(sup, '17-encarregado-completed', device, true);

    // --- coordinator: evidence review, validation, closed
    await expect(co.getByTestId('occ-evidence-completion').getByTestId('media-open')).toHaveCount(
      1,
      { timeout: 15_000 },
    );
    await co.getByTestId('occ-evidence-completion').getByTestId('media-open').click();
    await expect(co.getByTestId('media-image')).toBeVisible();
    await shot(co, '18-coordinator-evidence-review', device);
    await co.getByTestId('media-viewer').getByRole('button', { name: 'Fechar' }).first().click();
    await co.getByTestId('occ-action-validate').click();
    await co.getByTestId('occ-action-dialog').locator('#occ-note').fill('Conferido no local.');
    await shot(co, '19-coordinator-validation-dialog', device);
    await co.getByTestId('occ-action-dialog').getByTestId('occ-action-confirm').click();
    await expect(co.getByTestId('occ-closed-banner')).toBeVisible();
    await shot(co, '20-occurrence-closed', device, true);
    await co.getByTestId('notification-bell').click();
    await expect(co.getByTestId('notification-panel')).toBeVisible();
    await shot(co, '21-coordinator-notification-centre', device);
    await co.keyboard.press('Escape');

    // --- browser permission states in the bell (denied = real headless default)
    const denied = await browser.newContext({
      baseURL: 'http://127.0.0.1:3000',
      locale: 'pt-BR',
      deviceScaleFactor: 1,
      ...DEVICES[device],
    });
    const dp = await denied.newPage();
    await loginAs(dp, enc);
    await dp.getByTestId('notification-bell').click();
    await expect(dp.getByTestId('push-status')).toContainText('Bloqueadas');
    await shot(dp, '22-push-blocked-by-browser', device);
    await denied.close();

    await sup.context().close();
    await co.context().close();
  });
}

for (const device of Object.keys(DEVICES) as Device[]) {
  test(`public form without tips + confirmation — ${device}`, async ({ browser }) => {
    const a = await condominiumWithQr(`Form ${device}`);
    const context = await browser.newContext({
      baseURL: 'http://127.0.0.1:3000',
      locale: 'pt-BR',
      deviceScaleFactor: 1,
      ...DEVICES[device],
    });
    const page = await context.newPage();
    resetPublicFormLimits();
    await page.goto(`/q/${a.token}`);
    await expect(page.getByTestId('pf-submit')).toBeVisible();
    await expect(page.getByTestId('pf-guidance')).toHaveCount(0);
    await shot(page, '24-public-form-no-tips', device, true);
    await page.getByTestId('pf-category').first().click();
    await page.getByTestId('pf-observation').fill('Lâmpada queimada no hall.');
    await page.getByTestId('pf-submit').click();
    await expect(page.getByTestId('pf-protocol')).toBeVisible();
    await shot(page, '25-public-form-confirmation', device);
    await context.close();
  });
}

test.afterAll(async () => {
  await serviceClient()
    .from('condominiums')
    .update({ is_active: false, archived_at: new Date().toISOString() })
    .like('name', `Condomínio Teste % ${RUN}`)
    .eq('is_active', true);
});
