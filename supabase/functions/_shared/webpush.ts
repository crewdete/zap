/**
 * Web Push message encryption (RFC 8291, "aes128gcm" content coding, RFC 8188) and VAPID
 * authentication (RFC 8292), using only the Web Crypto API. No third-party dependency, so the
 * same file runs in the dispatch-push Edge Function (Deno) and in the web unit tests (Node).
 *
 * See docs/NOTIFICATION_SYSTEM.md § 3.
 */

export interface PushTarget {
  endpoint: string;
  /** Subscription public key (base64url, uncompressed P-256 point, 65 bytes). */
  p256dh: string;
  /** Subscription authentication secret (base64url, 16 bytes). */
  auth: string;
}

export interface VapidKeys {
  /** Application server public key (base64url, uncompressed P-256 point, 65 bytes). */
  publicKey: string;
  /** Application server private key (base64url, 32-byte scalar "d"). */
  privateKey: string;
  /** Contact for the push service: "mailto:…" or an https URL. */
  subject: string;
}

export interface PushRequest {
  url: string;
  headers: Record<string, string>;
  body: Uint8Array;
}

const enc = new TextEncoder();
const RECORD_SIZE = 4096;

export function b64urlEncode(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/** Copies into a fresh ArrayBuffer (Web Crypto rejects views over shared or larger buffers). */
function buf(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer as ArrayBuffer;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number) {
  const key = await crypto.subtle.importKey('raw', buf(ikm), 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: buf(salt), info: buf(info) },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

function checkPoint(bytes: Uint8Array, what: string) {
  if (bytes.length !== 65 || bytes[0] !== 4) throw new Error(`${what} is not an uncompressed P-256 point`);
}

/**
 * Encrypts one push message for a subscription (single record, RFC 8291 § 4).
 * Optional `ephemeral` and `salt` exist only so tests can reproduce a known vector.
 */
export async function encryptPayload(
  target: Pick<PushTarget, 'p256dh' | 'auth'>,
  plaintext: Uint8Array,
  options: { ephemeral?: CryptoKeyPair; salt?: Uint8Array } = {},
): Promise<Uint8Array> {
  const uaPublic = b64urlDecode(target.p256dh);
  const authSecret = b64urlDecode(target.auth);
  checkPoint(uaPublic, 'p256dh');
  if (authSecret.length < 16) throw new Error('auth secret too short');
  if (plaintext.length > RECORD_SIZE - 17 - 86) throw new Error('payload too large');

  const ephemeral =
    options.ephemeral ??
    ((await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
      'deriveBits',
    ])) as CryptoKeyPair);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey));
  const uaKey = await crypto.subtle.importKey(
    'raw',
    buf(uaPublic),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, ephemeral.privateKey, 256),
  );

  const keyInfo = concat(enc.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const salt = options.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const aesKey = await crypto.subtle.importKey('raw', buf(cek), 'AES-GCM', false, ['encrypt']);
  // Single (last) record: plaintext followed by the 0x02 delimiter, no padding.
  const record = concat(plaintext, new Uint8Array([2]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(nonce) }, aesKey, buf(record)),
  );

  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, ciphertext);
}

/** VAPID JWT (ES256) for the push service origin, valid for `seconds` (≤ 24 h). */
export async function vapidAuthorization(
  endpoint: string,
  keys: VapidKeys,
  seconds = 12 * 3600,
  now = Math.floor(Date.now() / 1000),
): Promise<string> {
  const pub = b64urlDecode(keys.publicKey);
  checkPoint(pub, 'VAPID public key');
  const d = b64urlDecode(keys.privateKey);
  if (d.length !== 32) throw new Error('VAPID private key must be 32 bytes');
  const key = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      d: b64urlEncode(d),
      x: b64urlEncode(pub.subarray(1, 33)),
      y: b64urlEncode(pub.subarray(33, 65)),
      ext: false,
    },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const header = b64urlEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64urlEncode(
    enc.encode(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: now + Math.min(seconds, 24 * 3600),
        sub: keys.subject,
      }),
    ),
  );
  const unsigned = `${header}.${claims}`;
  // Web Crypto returns the raw r||s signature, which is exactly the JOSE ES256 format.
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, buf(enc.encode(unsigned))),
  );
  return `vapid t=${unsigned}.${b64urlEncode(signature)}, k=${keys.publicKey}`;
}

/** Builds the HTTP request that delivers `payload` to one subscription. */
export async function buildPushRequest(
  target: PushTarget,
  payload: unknown,
  keys: VapidKeys,
  options: { ttl: number; topic?: string; urgency?: 'very-low' | 'low' | 'normal' | 'high' },
): Promise<PushRequest> {
  const body = await encryptPayload(target, enc.encode(JSON.stringify(payload)));
  const headers: Record<string, string> = {
    Authorization: await vapidAuthorization(target.endpoint, keys),
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    TTL: String(Math.max(0, Math.floor(options.ttl))),
    Urgency: options.urgency ?? 'normal',
  };
  // Topic (≤ 32 URL-safe characters): a newer message for the same occurrence replaces an
  // undelivered older one at the push service.
  if (options.topic && /^[A-Za-z0-9_-]{1,32}$/.test(options.topic)) headers.Topic = options.topic;
  return { url: target.endpoint, headers, body };
}
