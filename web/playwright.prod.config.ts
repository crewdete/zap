import { defineConfig, devices } from '@playwright/test';

/**
 * PRODUCTION-BUILD tests (docs/DEPLOYMENT.md § 4): the app is built with `vite build` (no dev
 * server) and served by scripts/serve-vercel.mjs, which applies the repository's vercel.json
 * headers and rewrites exactly as Vercel does. Backed by the local Supabase stack.
 *
 *  - :4173 — Vercel PRODUCTION build (VERCEL_ENV=production) with no explicit QR base: the official URL default;
 *  - :4174 — build WITHOUT it (QR generation must be blocked).
 * The :4173 build reports errors to the local mock ingest server of e2e/monitoringMock.ts
 * (VITE_SENTRY_DSN); serve-vercel adds only that origin to the CSP connect-src.
 */
const MOCK_INGEST = 'http://127.0.0.1:9417';
const LOCAL = '--local-supabase=http://127.0.0.1:54321';
export default defineConfig({
  testDir: './e2e/prod',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  globalSetup: './e2e/global-setup.ts',
  use: { trace: 'off', locale: 'pt-BR' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command:
        `VERCEL_ENV=production VITE_PUBLIC_FORM_BASE_URL= VITE_PUBLIC_APP_URL= VITE_SENTRY_DSN=http://e2e@127.0.0.1:9417/42 VITE_APP_ENV=e2e-production npx vite build --outDir dist-prod-e2e --emptyOutDir && ` +
        `node scripts/serve-vercel.mjs --port=4173 --dist=dist-prod-e2e ${LOCAL} --extra-connect=${MOCK_INGEST}`,
      url: 'http://127.0.0.1:4173/version.json',
      reuseExistingServer: false,
      timeout: 240_000,
    },
    {
      command:
        `VITE_PUBLIC_FORM_BASE_URL= VITE_APP_ENV=e2e-production npx vite build --outDir dist-prod-e2e-noqr --emptyOutDir && ` +
        `node scripts/serve-vercel.mjs --port=4174 --dist=dist-prod-e2e-noqr ${LOCAL}`,
      url: 'http://127.0.0.1:4174/version.json',
      reuseExistingServer: false,
      timeout: 240_000,
    },
  ],
});
