import { defineConfig, devices } from '@playwright/test';

/**
 * E2E tests run against the REAL local Supabase stack (npx supabase start) and the Vite dev
 * server. Required env: SUPABASE_URL, SUPABASE_SECRET_KEY (local only; used by fixtures to
 * seed and to change state server-side, never by the app). See docs/AUTHENTICATION.md § Testing.
 */
export default defineConfig({
  testDir: './e2e',
  // The demo suite needs the demo build (playwright.demo.config.ts).
  testIgnore: ['demo/**', 'prod/**'],
  fullyParallel: false,
  workers: 1, // tests change shared database state (deactivation, language, passwords)
  retries: 0,
  reporter: [['list']],
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL: 'http://127.0.0.1:3000',
    trace: 'off',
    locale: 'pt-BR',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run dev',
    url: 'http://127.0.0.1:3000',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
