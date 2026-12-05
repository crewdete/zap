/**
 * Fails if a normal (non-demo) build contains demonstration code or data. Run after
 * `npm run build`:  node scripts/check-no-demo.mjs [dist]
 *
 * The demo mode is compiled in only when the bundle is built with VITE_DEMO_MODE=true (see
 * src/demo/config.ts); a production build must contain no demo page, demo accounts or password.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { DEMO_PASSWORD, DEMO_STAFF } from './demo-data.mjs';

const dist = path.resolve(process.argv[2] ?? 'dist');
const needles = [
  DEMO_PASSWORD,
  'demo.zap.test',
  'demo-enter-',
  'demo-badge',
  'demo-unavailable',
  ...DEMO_STAFF.map((s) => s.name),
];
const problems = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(js|mjs|css|html|json|webmanifest|txt)$/.test(name)) {
      if (/^DemoPage/i.test(name)) problems.push(`${name}: demo page chunk`);
      const text = readFileSync(p, 'utf8');
      for (const n of needles)
        if (text.includes(n)) problems.push(`${path.relative(dist, p)}: contains "${n}"`);
    }
  }
}

walk(dist);
if (problems.length) {
  console.error('Demo code found in the build:\n' + problems.join('\n'));
  process.exit(1);
}
console.log(`No demo code in ${path.relative(process.cwd(), dist) || dist}.`);
