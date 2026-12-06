import { describe, expect, it } from 'vitest';
import {
  allowOriginFor,
  parseAllowedOrigins,
} from '../../../supabase/functions/_shared/corsPolicy';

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
});
