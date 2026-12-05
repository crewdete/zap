import { describe, expect, it } from 'vitest';
import { isLocalOrPrivateHost } from './config';

describe('demo host guard', () => {
  it('accepts only local and private-network Supabase URLs', () => {
    for (const ok of [
      'http://127.0.0.1:54321',
      'http://localhost:54321',
      'http://192.168.0.12:54321',
      'http://10.1.2.3:54321',
      'http://172.16.5.4:54321',
      'http://172.31.255.1:54321',
      'http://meu-mac.local:54321',
    ]) {
      expect(isLocalOrPrivateHost(ok), ok).toBe(true);
    }
  });

  it('refuses hosted projects and look-alikes', () => {
    for (const bad of [
      'https://abcd.supabase.co',
      'https://192.168.example.com',
      'https://localhost.example.com',
      'http://172.32.0.1:54321',
      'http://11.0.0.1',
      'not a url',
      undefined,
    ]) {
      expect(isLocalOrPrivateHost(bad), String(bad)).toBe(false);
    }
  });
});
