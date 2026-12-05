/**
 * Test-side Web Push receiver (Node crypto, independent of the Web Crypto implementation in
 * supabase/functions/_shared/webpush.ts): creates a browser-like subscription key pair and
 * decrypts aes128gcm messages (RFC 8291) and checks VAPID JWTs (RFC 8292).
 * Used by the unit tests and by the E2E mock push service. Never part of the app bundle.
 */
import {
  createDecipheriv,
  createECDH,
  createPublicKey,
  hkdfSync,
  randomBytes,
  verify,
} from 'node:crypto';

export interface TestSubscriber {
  p256dh: string;
  auth: string;
  decrypt(body: Uint8Array): string;
}

function hkdf(salt: Buffer, ikm: Buffer, info: Buffer, length: number): Buffer {
  return Buffer.from(hkdfSync('sha256', ikm, salt, info, length));
}

export function createSubscriber(): TestSubscriber {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const uaPublic = ecdh.getPublicKey();
  const authSecret = randomBytes(16);
  return {
    p256dh: uaPublic.toString('base64url'),
    auth: authSecret.toString('base64url'),
    decrypt(body: Uint8Array): string {
      const b = Buffer.from(body);
      const salt = b.subarray(0, 16);
      const rs = b.readUInt32BE(16);
      const idlen = b[20]!;
      const asPublic = b.subarray(21, 21 + idlen);
      const ciphertext = b.subarray(21 + idlen);
      if (rs < 18 || ciphertext.length > rs) throw new Error('bad record size');
      const secret = ecdh.computeSecret(asPublic);
      const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
      const ikm = hkdf(authSecret, secret, keyInfo, 32);
      const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
      const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
      const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
      decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
      const plain = Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]);
      // Strip padding and the last-record delimiter (0x02).
      let end = plain.length - 1;
      while (end >= 0 && plain[end] === 0) end--;
      if (plain[end] !== 2) throw new Error('missing last-record delimiter');
      return plain.subarray(0, end).toString('utf8');
    },
  };
}

/** Verifies a "vapid t=<jwt>, k=<key>" header; returns the JWT claims. */
export function verifyVapid(header: string, expectedPublicKey: string): Record<string, unknown> {
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(header);
  if (!m) throw new Error('not a VAPID header');
  const [jwt, k] = [m[1]!, m[2]!];
  if (k !== expectedPublicKey) throw new Error('unexpected VAPID public key');
  const [h, c, s] = jwt.split('.');
  const raw = Buffer.from(k, 'base64url');
  const key = createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: raw.subarray(1, 33).toString('base64url'),
      y: raw.subarray(33).toString('base64url'),
    },
    format: 'jwk',
  });
  const ok = verify(
    'sha256',
    Buffer.from(`${h}.${c}`),
    { key, dsaEncoding: 'ieee-p1363' },
    Buffer.from(s!, 'base64url'),
  );
  if (!ok) throw new Error('bad VAPID signature');
  if (JSON.parse(Buffer.from(h!, 'base64url').toString()).alg !== 'ES256')
    throw new Error('bad alg');
  return JSON.parse(Buffer.from(c!, 'base64url').toString()) as Record<string, unknown>;
}
