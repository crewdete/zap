import { defineConfig, devices } from '@playwright/test';

/**
 * Phase 06.1 demo suite: runs the DEMO build (`node scripts/demo.mjs start --port=3100`) against
 * the LOCAL Supabase stack. The runner seeds the fictional demo data if it is missing. Required
 * env as for the main suite: SUPABASE_URL, SUPABASE_SECRET_KEY (local only, used by assertions).
 *
 *   npx playwright test -c playwright.demo.config.ts --trace off
 */
export default defineConfig({
  testDir: './e2e/demo',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:3100',
    trace: 'off',
    locale: 'pt-BR',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node scripts/demo.mjs start --port=3100',
    url: 'http://127.0.0.1:3100/demo',
    reuseExistingServer: true,
    timeout: 600_000,
  },
});
