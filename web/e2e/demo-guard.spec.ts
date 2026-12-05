import { expect, test } from '@playwright/test';
import { loginAndWait } from './helpers';

/**
 * Phase 06.1 — the demonstration mode must not exist outside a demo build. This suite runs
 * against the normal app (no VITE_DEMO_MODE): no /demo route, no demo link, no role switcher,
 * and the demo accounts cannot sign in (they are never created outside the local demo seed).
 * The production bundle itself is checked by `npm run check:demo`.
 */

test('normal build: no demo page, no demo link, signed-out users go to the login page', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByTestId('login-demo-link')).toHaveCount(0);
  await page.goto('/demo');
  await expect(page.getByTestId('demo-page')).toHaveCount(0);
  await expect(page.getByTestId('demo-enter-admin')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Página não encontrada' })).toBeVisible();
});

test('normal build: signed-in shell has no DEMO badge and account management stays available', async ({
  page,
}) => {
  await loginAndWait(page, 'admin');
  await expect(page.getByTestId('demo-badge')).toHaveCount(0);
  await page.goto('/admin/team');
  await expect(page.getByTestId('demo-accounts-disabled')).toHaveCount(0);
  await page.goto('/admin/team/new');
  await expect(page.getByTestId('demo-unavailable')).toHaveCount(0);
});
