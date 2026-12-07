import { describe, expect, it } from 'vitest';
import {
  buildEnvelope,
  parseDsn,
  parseStack,
  scrub,
  scrubUrl,
} from '../../../supabase/functions/_shared/monitoringCore';

describe('monitoring core', () => {
  it('parses a Sentry DSN into the envelope endpoint (public key only)', () => {
    const d = parseDsn('https://abc123@o42.ingest.sentry.io/4507')!;
    expect(d.envelopeUrl).toBe(
      'https://o42.ingest.sentry.io/api/4507/envelope/?sentry_key=abc123&sentry_version=7&sentry_client=zpc-monitor%2F1.0',
    );
    expect(parseDsn('http://k@self.host/prefix/7')!.envelopeUrl).toContain(
      'http://self.host/prefix/api/7/envelope/',
    );
    for (const bad of [
      undefined,
      '',
      'not a url',
      'https://o1.ingest.sentry.io/1',
      'https://k@h/x',
    ])
      expect(parseDsn(bad)).toBeNull();
  });

  it('removes personal data and credentials from text', () => {
    const s = scrub(
      'fail for ana.lima@zap.test with eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig Bearer abc.def ' +
        'at /q/XUFIX6HSQheI5EztVEjBnw?token_hash=9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08 ' +
        'user 0b5c2c4e-8e3e-4a1f-9d7c-2a4f1e6b9c11 phone +55 11 98765-4321 token XUFIX6HSQheI5EztVEjBnw',
    );
    expect(s).not.toMatch(/ana\.lima|eyJ|abc\.def|XUFIX6|9f86d0|0b5c2c4e|98765/);
    expect(s).toContain('[email]');
    expect(s).toContain('[jwt]');
    expect(s).toContain('/q/[token]');
    expect(s).toContain('[id]');
  });

  it('drops query and fragment from URLs and masks the QR token, keeping bundle names', () => {
    expect(scrubUrl('https://app.example/reset-password?token_hash=abc&type=recovery#x')).toBe(
      'https://app.example/reset-password',
    );
    expect(scrubUrl('https://app.example/q/XUFIX6HSQheI5EztVEjBnw')).toBe(
      'https://app.example/q/[token]',
    );
    expect(scrubUrl('https://app.example/assets/QrCodeDetailPage-CJ8bK2Zp.js')).toBe(
      'https://app.example/assets/QrCodeDetailPage-CJ8bK2Zp.js',
    );
  });

  it('parses V8 and Firefox stack frames, outermost first', () => {
    const frames = parseStack(
      'Error: x\n    at inner (https://a.example/assets/index-1.js:10:5)\n    at https://a.example/assets/index-1.js:20:7\nouter@https://a.example/assets/vendor-2.js:3:4',
    );
    expect(frames.map((f) => f.lineno)).toEqual([3, 20, 10]);
    expect(frames[2]).toMatchObject({ function: 'inner', colno: 5 });
  });

  it('builds a three-line envelope with release, environment and scrubbed content', () => {
    const dsn = parseDsn('https://k@o1.ingest.sentry.io/9')!;
    const [header, item, event] = buildEnvelope(
      {
        message: 'boom for x@y.com',
        platform: 'javascript',
        release: '1.0.0+abc',
        environment: 'production',
        url: 'https://app.example/q/XUFIX6HSQheI5EztVEjBnw?a=1',
        tags: { surface: 'public-form' },
      },
      dsn,
    )
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(header!.event_id).toMatch(/^[0-9a-f]{32}$/);
    expect(item).toEqual({ type: 'event' });
    expect(event).toMatchObject({
      release: '1.0.0+abc',
      environment: 'production',
      level: 'error',
      request: { url: 'https://app.example/q/[token]' },
      tags: { surface: 'public-form' },
    });
    expect(JSON.stringify(event)).not.toContain('x@y.com');
    expect(event).not.toHaveProperty('user');
  });
});
