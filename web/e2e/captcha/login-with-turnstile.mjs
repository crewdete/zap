/**
 * Browser half of scripts/captcha-test.sh: the real sign-in page, built with Cloudflare's
 * documented TEST site key (always passes, returns the dummy token XXXX.DUMMY.TOKEN.XXXX),
 * against the disposable CAPTCHA-enabled stack. Proves the widget renders under the app,
 * the token reaches the username sign-in function (auth-login, which forwards it to Supabase
 * Auth), and a session is issued.
 * Usage: APP_URL=http://127.0.0.1:3100 USERNAME=… PASSWORD=… node e2e/captcha/login-with-turnstile.mjs
 */
/* global document */
import { chromium } from '@playwright/test';

const { APP_URL, USERNAME, PASSWORD } = process.env;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ locale: 'pt-BR' });
  await page.goto(`${APP_URL}/login`);
  await page.locator('#username').fill(USERNAME);
  await page.getByLabel('Senha', { exact: true }).fill(PASSWORD);
  await page.waitForFunction(
    () => document.querySelector('input[name="cf-turnstile-response"]')?.value,
    null,
    { timeout: 30_000 },
  );
  console.log('PASS  Turnstile widget rendered and produced a token (test site key)');
  const [request] = await Promise.all([
    page.waitForRequest(
      (r) => r.url().includes('/functions/v1/auth-login') && r.method() === 'POST',
    ),
    page.getByRole('button', { name: 'Entrar' }).click(),
  ]);
  const body = request.postDataJSON();
  const token = body?.captcha_token;
  if (!token) throw new Error('sign-in request carried no captcha token');
  console.log('PASS  the sign-in request carries the widget token');
  const response = await request.response();
  const json = await response.json();
  if (response.status() !== 200 || !json.access_token)
    throw new Error(`sign-in with the widget token failed: ${response.status()}`);
  console.log('PASS  Supabase Auth verified the token with Cloudflare and issued a session');
} finally {
  await browser.close();
}
