#!/usr/bin/env node
/**
 * Tauri 2 update manifest (latest.json) for the Windows x64 installer.
 *   node make-latest-json.mjs <version> <installer URL> <installer .sig file> [notes]
 * Prints the JSON. The installed app downloads latest.json from
 * https://github.com/crewdete/zap/releases/latest/download/latest.json, verifies the
 * installer against `signature` with its built-in public key, then installs it.
 */
import { readFileSync } from 'node:fs';

const [version, url, sigFile, notes = ''] = process.argv.slice(2);
if (!version || !url || !sigFile) {
  console.error('usage: make-latest-json.mjs <version> <url> <sig file> [notes]');
  process.exit(2);
}
const manifest = {
  version,
  notes,
  pub_date: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  platforms: {
    'windows-x86_64': { signature: readFileSync(sigFile, 'utf8').trim(), url },
  },
};
console.log(JSON.stringify(manifest, null, 2));
