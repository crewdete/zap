import { describe, expect, it } from 'vitest';
import { clientIpFrom, clientIpSource } from '../../../supabase/functions/_shared/clientIp';

describe('Edge Function client address source (D-04)', () => {
  it('defaults to the Cloudflare header on hosted projects and xff-right locally', () => {
    expect(clientIpSource(undefined, 'https://abc.supabase.co')).toBe('cf-connecting-ip');
    expect(clientIpSource('', 'https://abc.supabase.co')).toBe('cf-connecting-ip');
    expect(clientIpSource(undefined, 'http://kong:8000')).toBe('xff-right');
    expect(clientIpSource(undefined, undefined)).toBe('xff-right');
  });

  it('an explicit setting always wins', () => {
    expect(clientIpSource('xff-left', 'https://abc.supabase.co')).toBe('xff-left');
    expect(clientIpSource(' X-Real-IP ', 'http://kong:8000')).toBe('x-real-ip');
  });

  it('reads the chosen header or X-Forwarded-For entry', () => {
    const req = new Request('https://x.test', {
      headers: {
        'x-forwarded-for': '1.1.1.1, 2.2.2.2',
        'cf-connecting-ip': '3.3.3.3',
      },
    });
    expect(clientIpFrom(req, 'xff-right')).toBe('2.2.2.2');
    expect(clientIpFrom(req, 'xff-left')).toBe('1.1.1.1');
    expect(clientIpFrom(req, 'cf-connecting-ip')).toBe('3.3.3.3');
    expect(clientIpFrom(new Request('https://x.test'), 'cf-connecting-ip')).toBe('unknown');
  });
});
