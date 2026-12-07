#!/usr/bin/env node
/**
 * Keeps web/vercel.json in step with the repository-root vercel.json (docs/DEPLOYMENT.md § 2).
 *
 * Vercel reads vercel.json ONLY from the project's Root Directory. The root file serves a
 * project whose Root Directory is the repository root; this copy serves one whose Root
 * Directory is `web`. Same routing and security headers either way. Only the paths of the
 * install / build / output steps differ.
 *
 *   node scripts/vercel-config.mjs          write web/vercel.json
 *   node scripts/vercel-config.mjs --check  fail if it is out of date (CI)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const rootFile = fileURLToPath(new URL('../../vercel.json', import.meta.url));
const webFile = fileURLToPath(new URL('../vercel.json', import.meta.url));
const root = JSON.parse(readFileSync(rootFile, 'utf8'));

const expected = {
  ...root,
  installCommand: 'npm ci',
  buildCommand: 'npm run build',
  outputDirectory: 'dist',
};
for (const [key, value] of Object.entries({
  installCommand: 'npm ci --prefix web',
  buildCommand: 'npm run build --prefix web',
  outputDirectory: 'web/dist',
})) {
  if (root[key] !== value) {
    console.error(
      `vercel.json: ${key} is "${root[key]}", expected "${value}" (update this script too)`,
    );
    process.exit(1);
  }
}
const text = `${JSON.stringify(expected, null, 2)}\n`;

if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = readFileSync(webFile, 'utf8');
  } catch {
    // missing
  }
  if (current !== text) {
    console.error('web/vercel.json is out of date: run  node scripts/vercel-config.mjs');
    process.exit(1);
  }
  console.log('web/vercel.json matches vercel.json');
} else {
  writeFileSync(webFile, text);
  console.log('wrote web/vercel.json');
}
