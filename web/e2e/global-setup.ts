import { execFileSync } from 'node:child_process';
import { assertLocalEnv, resetLoginLimits, resetPublicFormLimits } from './helpers';

/** Resets the local fixtures before every run so tests are deterministic. */
export default function globalSetup() {
  const { url, secret } = assertLocalEnv();
  execFileSync('node', ['e2e/seed-local.mjs'], {
    stdio: 'inherit',
    env: { ...process.env, SUPABASE_URL: url, SUPABASE_SECRET_KEY: secret },
  });
  resetPublicFormLimits();
  resetLoginLimits();
}
