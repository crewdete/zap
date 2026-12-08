import { expect, test } from '@playwright/test';
import { loginAndWait } from './helpers';

// 1.1.0: website sidebar download, Settings page, Audit item removed (docs/CHANGELOG.md).
const INSTALLER =
  'https://github.com/crewdete/zap/releases/latest/download/ZapProConnect-Setup.exe';

for (const who of ['admin', 'supervisor'] as const) {
  test(`${who}: sidebar download, Settings page, no Audit item`, async ({ page }) => {
    await loginAndWait(page, who);
    const nav = page.getByRole('navigation').first();

    // Direct download of the Windows installer, below the main navigation (website only).
    const download = page.getByTestId('sidebar-desktop-download');
    await expect(download).toBeVisible();
    await expect(download).toHaveText(/Baixar aplicativo Windows/);
    await expect(download).toHaveAttribute('href', INSTALLER);
    await expect(download).toHaveAttribute('download', /.*/);

    // The Audit tab is gone from the interface.
    await expect(page.getByRole('link', { name: 'Auditoria' })).toHaveCount(0);
    await expect(nav.getByText('Auditoria')).toHaveCount(0);

    // Settings: dark mode on/off; Windows-only switches are not offered on the website.
    await page.getByRole('link', { name: 'Configurações' }).first().click();
    await expect(page).toHaveURL(/\/settings$/);
    const dark = page.getByTestId('setting-dark-mode');
    await expect(dark).toHaveAttribute('role', 'switch');
    await expect(page.getByTestId('setting-autostart')).toHaveCount(0);
    await expect(page.getByTestId('setting-notifications')).toHaveCount(0);
    const wasOn = (await dark.getAttribute('aria-checked')) === 'true';
    await dark.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', wasOn ? 'light' : 'dark');
    await expect(dark).toHaveAttribute('aria-checked', String(!wasOn));
    // The choice survives a reload.
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', wasOn ? 'light' : 'dark');
    await page.getByTestId('setting-dark-mode').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', wasOn ? 'dark' : 'light');

    // No update bar on the website (Windows app only).
    await expect(page.getByTestId('update-bar')).toHaveCount(0);
  });
}
