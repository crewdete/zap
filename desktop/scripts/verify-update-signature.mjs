#!/usr/bin/env node
/**
 * Independent check of a Tauri update signature (docs/DESKTOP.md § Updates), the same
 * verification the updater performs before installing (minisign format: Ed25519 over the
 * BLAKE2b-512 hash of the file, plus the signed "trusted comment").
 *
 *   node scripts/verify-update-signature.mjs <file> <file.sig> <public key (base64, as in
 *        tauri.conf.json plugins.updater.pubkey)>
 * Exit 0 = valid; 1 = invalid (tampered file, wrong key, malformed signature).
 */
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

const [file, sigFile, pubB64] = process.argv.slice(2);
if (!file || !sigFile || !pubB64) {
  console.error('usage: verify-update-signature.mjs <file> <file.sig> <pubkey-base64>');
  process.exit(2);
}

const lines = (b64) => Buffer.from(b64.trim(), 'base64').toString('utf8').trim().split('\n');
function ed25519(raw) {
  // SubjectPublicKeyInfo prefix for a raw 32-byte Ed25519 key.
  const der = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw]);
  return createPublicKey({ key: der, format: 'der', type: 'spki' });
}
function invalid(reason) {
  console.error(`INVALID  ${reason}`);
  process.exit(1);
}

const pub = Buffer.from(lines(pubB64)[1], 'base64');
if (pub.length !== 42 || pub.subarray(0, 2).toString() !== 'Ed') invalid('malformed public key');
const keyId = pub.subarray(2, 10);
const key = ed25519(pub.subarray(10));

const sigLines = lines(readFileSync(sigFile, 'utf8'));
if (sigLines.length < 4 || !sigLines[2].startsWith('trusted comment: '))
  invalid('malformed signature file');
const sig = Buffer.from(sigLines[1], 'base64');
if (sig.length !== 74) invalid('malformed signature');
const alg = sig.subarray(0, 2).toString();
if (!sig.subarray(2, 10).equals(keyId)) invalid('signed with a different key');

const data = readFileSync(file);
const message = alg === 'ED' ? createHash('blake2b512').update(data).digest() : alg === 'Ed' ? data : null;
if (!message) invalid(`unknown algorithm ${alg}`);
if (!verify(null, message, key, sig.subarray(10))) invalid('file does not match the signature');

const trusted = Buffer.from(sigLines[2].slice('trusted comment: '.length));
const globalSig = Buffer.from(sigLines[3], 'base64');
if (!verify(null, Buffer.concat([sig.subarray(10), trusted]), key, globalSig))
  invalid('trusted comment was altered');

console.log(`VALID  ${file} (key ${Buffer.from(keyId).reverse().toString('hex').toUpperCase()})`);
