import { describe, expect, it } from 'vitest';
import {
  PRODUCTION_DEFAULT_ORIGINS,
  allowOriginFor,
  effectiveAllowedOrigins,
  parseAllowedOrigins,
} from '../../../supabase/functions/_shared/corsPolicy';
import { OFFICIAL_PUBLIC_URL } from '../config/officialUrl';

describe('Edge Function CORS origin policy', () => {
  const allowed = parseAllowedOrigins(' https://app.example.com/ , http://tauri.localhost ,, ');

  it('parses the ALLOWED_ORIGINS secret', () => {
    expect(allowed).toEqual(['https://app.example.com', 'http://tauri.localhost']);
  });

  it('echoes only listed origins once ALLOWED_ORIGINS is set', () => {
    expect(allowOriginFor('https://app.example.com', allowed)).toBe('https://app.example.com');
    expect(allowOriginFor('http://tauri.localhost', allowed)).toBe('http://tauri.localhost');
    expect(allowOriginFor('https://evil.example', allowed)).toBeNull();
    expect(allowOriginFor('https://app.example.com.evil.example', allowed)).toBeNull();
    expect(allowOriginFor('null', allowed)).toBeNull();
    expect(allowOriginFor(null, allowed)).toBeNull();
  });

  it('is open ("*") only while unconfigured (local development)', () => {
    expect(allowOriginFor('https://anything.example', parseAllowedOrigins(''))).toBe('*');
    expect(allowOriginFor(null, parseAllowedOrigins(undefined))).toBe('*');
  });

  it('fails closed when ALLOWED_ORIGINS is missing on a hosted or production project', () => {
    const hosted = 'https://abcdefghijklmnop.supabase.co';
    expect(effectiveAllowedOrigins(undefined, undefined, hosted)).toEqual([
      'https://zappro-beige.vercel.app',
      'http://tauri.localhost',
    ]);
    expect(effectiveAllowedOrigins('', 'production', 'http://kong:8000')).toEqual(
      PRODUCTION_DEFAULT_ORIGINS,
    );
    // Local development keeps the wildcard; an explicit list always wins.
    expect(effectiveAllowedOrigins(undefined, 'local', 'http://kong:8000')).toEqual([]);
    expect(effectiveAllowedOrigins('https://a.example', undefined, hosted)).toEqual([
      'https://a.example',
    ]);
    const prod = effectiveAllowedOrigins(undefined, undefined, hosted);
    expect(allowOriginFor('https://zappro-beige.vercel.app', prod)).toBe(
      'https://zappro-beige.vercel.app',
    );
    expect(allowOriginFor('https://evil.example', prod)).toBeNull();
    expect(allowOriginFor('https://zappro-git-x-crewdetes-projects.vercel.app', prod)).toBeNull();
  });

  it('uses the same official URL as the web app', () => {
    expect(PRODUCTION_DEFAULT_ORIGINS[0]).toBe(OFFICIAL_PUBLIC_URL);
  });
});
