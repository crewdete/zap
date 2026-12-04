/**
 * Fails if the production bundle (dist/) contains anything that looks like a privileged
 * Supabase credential. Run after `npm run build`:  node scripts/check-bundle-secrets.mjs
 *
 * Checks:
 *  - new-format secret keys (sb_secret_…)
 *  - legacy JWT keys whose payload role is service_role
 *  - the literal value of SUPABASE_SECRET_KEY, if present in the environment
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const dist = path.resolve(process.argv[2] ?? 'dist');
const secret = process.env.SUPABASE_SECRET_KEY;
const jwtPattern = /eyJ[A-Za-z0-9_-]{8,}\.(eyJ[A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]{8,}/g;
const problems = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(js|mjs|css|html|json|webmanifest|map|txt)$/.test(name)) scan(p);
  }
}

function scan(file) {
  const text = readFileSync(file, 'utf8');
  const rel = path.relative(dist, file);
  if (/sb_secret_[A-Za-z0-9_-]{8,}/.test(text)) problems.push(`${rel}: sb_secret_ key`);
  if (secret && text.includes(secret)) problems.push(`${rel}: SUPABASE_SECRET_KEY value`);
  for (const m of text.matchAll(jwtPattern)) {
    try {
      const payload = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
      if (payload.role === 'service_role') problems.push(`${rel}: service_role JWT`);
    } catch {
      /* not a JWT */
    }
  }
}

walk(dist);
if (problems.length) {
  console.error('Privileged credentials found in the bundle:\n' + problems.join('\n'));
  process.exit(1);
}
console.log(`No privileged credentials found in ${path.relative(process.cwd(), dist) || dist}.`);
