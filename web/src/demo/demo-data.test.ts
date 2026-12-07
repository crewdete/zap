import { describe, expect, it } from 'vitest';
import { DEMO_STAFF, isLocalOrPrivateUrl } from '../../scripts/demo-data.mjs';
import { DEMO_ACCOUNTS } from './accounts';
import { isLocalOrPrivateHost } from './config';

describe('demo runner constants', () => {
  it('the role buttons use exactly the accounts the demo seed creates', () => {
    for (const account of DEMO_ACCOUNTS) {
      const seeded = DEMO_STAFF.find((s) => s.key === account.key);
      expect(seeded, account.key).toBeDefined();
      expect(seeded!.username).toBe(account.username);
      expect(seeded!.name).toBe(account.name);
      expect(seeded!.role).toBe(account.role);
    }
  });

  it('every demo identity is a fictional, clearly marked account on the reserved .test domain', () => {
    for (const s of DEMO_STAFF) {
      expect(s.email).toMatch(/^[a-z0-9.]+@demo\.zap\.test$/);
      expect(s.username).toMatch(/^[a-z0-9][a-z0-9._-]{2,31}$/);
      expect(s.name).toMatch(/\(demo\)$/);
    }
  });

  it('the seed and the app share the same local/private host rule', () => {
    const urls = [
      'http://127.0.0.1:54321',
      'http://localhost:54321',
      'http://192.168.0.12:54321',
      'http://10.1.2.3',
      'http://172.16.0.1',
      'http://172.32.0.1',
      'http://mac-mini.local:54321',
      'https://abcdefgh.supabase.co',
      'https://192.168.example.com',
      'http://8.8.8.8',
      'not a url',
    ];
    for (const url of urls) expect(isLocalOrPrivateUrl(url), url).toBe(isLocalOrPrivateHost(url));
    expect(isLocalOrPrivateUrl('https://abcdefgh.supabase.co')).toBe(false);
  });
});
