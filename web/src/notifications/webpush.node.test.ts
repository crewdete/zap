import { describe, expect, it } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import {
  b64urlDecode,
  b64urlEncode,
  buildPushRequest,
  encryptPayload,
} from '../../../supabase/functions/_shared/webpush';
import { PUSH_TYPES, pushPayload } from '../../../supabase/functions/_shared/pushMessages';
import { createSubscriber, verifyVapid } from '../../e2e/webpushDecrypt';

function vapidKeys() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-65);
  return {
    publicKey: Buffer.from(raw).toString('base64url'),
    privateKey: privateKey.export({ format: 'jwk' }).d!,
    subject: 'mailto:test@localhost.invalid',
  };
}

describe('Web Push encryption (RFC 8291) and VAPID (RFC 8292)', () => {
  it('base64url round-trips', () => {
    const bytes = new Uint8Array([0, 1, 250, 251, 252, 253, 254, 255]);
    expect(b64urlDecode(b64urlEncode(bytes))).toEqual(bytes);
    expect(b64urlEncode(bytes)).not.toMatch(/[+/=]/);
  });

  it('a payload encrypted by the dispatcher is decrypted by an independent receiver', async () => {
    const sub = createSubscriber();
    const text = JSON.stringify({ title: 'Nova manifestação', body: 'Protocolo ZP-2612-ABCDEF.' });
    const body = await encryptPayload(sub, new TextEncoder().encode(text));
    expect(body[20]).toBe(65); // keyid = ephemeral public key
    expect(new DataView(body.buffer).getUint32(16)).toBe(4096);
    expect(sub.decrypt(body)).toBe(text);
  });

  it('every message uses a fresh salt and ephemeral key', async () => {
    const sub = createSubscriber();
    const a = await encryptPayload(sub, new TextEncoder().encode('x'));
    const b = await encryptPayload(sub, new TextEncoder().encode('x'));
    expect(Buffer.from(a.subarray(0, 86)).equals(Buffer.from(b.subarray(0, 86)))).toBe(false);
  });

  it('another subscriber cannot decrypt it', async () => {
    const sub = createSubscriber();
    const other = createSubscriber();
    const body = await encryptPayload(sub, new TextEncoder().encode('secret'));
    expect(() => other.decrypt(body)).toThrow();
  });

  it('rejects malformed subscription keys and oversized payloads', async () => {
    const sub = createSubscriber();
    await expect(
      encryptPayload({ p256dh: 'AAAA', auth: sub.auth }, new Uint8Array(1)),
    ).rejects.toThrow();
    await expect(
      encryptPayload({ p256dh: sub.p256dh, auth: 'AAAA' }, new Uint8Array(1)),
    ).rejects.toThrow();
    await expect(encryptPayload(sub, new Uint8Array(4096))).rejects.toThrow(/too large/);
  });

  it('builds a request with a valid VAPID JWT, TTL, topic and aes128gcm body', async () => {
    const keys = vapidKeys();
    const sub = createSubscriber();
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc';
    const req = await buildPushRequest({ endpoint, ...sub }, { hello: 'world' }, keys, {
      ttl: 86400,
      topic: '0123456789abcdef0123456789abcdef',
    });
    expect(req.url).toBe(endpoint);
    expect(req.headers['Content-Encoding']).toBe('aes128gcm');
    expect(req.headers.TTL).toBe('86400');
    expect(req.headers.Topic).toBe('0123456789abcdef0123456789abcdef');
    expect(req.headers.Urgency).toBe('normal');
    const claims = verifyVapid(req.headers.Authorization!, keys.publicKey);
    expect(claims.aud).toBe('https://fcm.googleapis.com');
    expect(claims.sub).toBe(keys.subject);
    expect(Number(claims.exp)).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 24 * 3600);
    expect(JSON.parse(sub.decrypt(req.body))).toEqual({ hello: 'world' });
  });

  it('drops an invalid topic instead of sending it', async () => {
    const sub = createSubscriber();
    const req = await buildPushRequest({ endpoint: 'https://x.test/e', ...sub }, {}, vapidKeys(), {
      ttl: 60,
      topic: 'has spaces and is far too long for a topic header',
    });
    expect(req.headers.Topic).toBeUndefined();
  });
});

describe('push texts are lock-screen safe', () => {
  const base = {
    protocol: 'ZP-2612-ABCDEF',
    occurrenceId: '11111111-2222-4333-8444-555555555555',
    notificationId: 'n1',
  };

  it('exist for every event type in the three languages', () => {
    for (const locale of ['pt-BR', 'en', 'es']) {
      for (const type of PUSH_TYPES) {
        const p = pushPayload({ ...base, type, locale });
        expect(p.title.length).toBeGreaterThan(3);
        expect(p.body).toContain('ZP-2612-ABCDEF');
      }
    }
  });

  it('carry only the event, the protocol and the deep link', () => {
    const p = pushPayload({ ...base, type: 'closed', locale: 'pt-BR' });
    expect(p).toEqual({
      title: 'OCORRÊNCIA ENCERRADA!',
      body: 'Protocolo ZP-2612-ABCDEF. Toque para abrir.',
      url: '/occurrences/11111111-2222-4333-8444-555555555555',
      tag: 'occurrence-11111111-2222-4333-8444-555555555555',
      notificationId: 'n1',
    });
  });

  it('open the compliment or suggestion for feedback notifications (BR-110)', () => {
    const p = pushPayload({ ...base, type: 'feedback', locale: 'pt-BR' });
    expect(p).toEqual({
      title: 'Novo elogio ou sugestão',
      body: 'Protocolo ZP-2612-ABCDEF. Toque para abrir.',
      url: '/feedback/11111111-2222-4333-8444-555555555555',
      tag: 'feedback-11111111-2222-4333-8444-555555555555',
      notificationId: 'n1',
    });
  });

  it('fall back to pt-BR and never echo unexpected input', () => {
    const p = pushPayload({ ...base, type: 'whatever', locale: 'fr', protocol: '<script>' });
    expect(p.title).toBe('Nova manifestação');
    expect(p.body).toBe('Protocolo . Toque para abrir.');
  });
});
