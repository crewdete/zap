// Prints a NEW VAPID key pair for local development / staging (Phase 05, Web Push).
// Usage: node web/scripts/generate-vapid.mjs >> supabase/.env   (gitignored; never commit keys)
// The public key also goes to the web app as VITE_VAPID_PUBLIC_KEY.
import { generateKeyPairSync } from 'node:crypto';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const jwk = privateKey.export({ format: 'jwk' });
const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-65);
const b64url = (b) => Buffer.from(b).toString('base64url');
console.log(`VAPID_PUBLIC_KEY=${b64url(raw)}`);
console.log(`VAPID_PRIVATE_KEY=${jwk.d}`);
console.log('VAPID_SUBJECT=mailto:dev@localhost.invalid');
