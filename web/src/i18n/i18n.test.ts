import { describe, expect, it } from 'vitest';
import { DEFAULT_LOCALE, LOCALE_NAMES, SUPPORTED_LOCALES, resolveLocale } from './locales';
import {
  DICTIONARIES,
  formatDateTime,
  formatNumber,
  interpolate,
  lookup,
  translate,
} from './translate';

function leaves(obj: unknown, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out[key] = v;
    else Object.assign(out, leaves(v, key));
  }
  return out;
}
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('locales', () => {
  it('supports exactly pt-BR, en and es with pt-BR as default', () => {
    expect(SUPPORTED_LOCALES).toEqual(['pt-BR', 'en', 'es']);
    expect(DEFAULT_LOCALE).toBe('pt-BR');
  });
  it('names each language in its own language', () => {
    expect(LOCALE_NAMES).toEqual({ 'pt-BR': 'Português', en: 'English', es: 'Español' });
  });
  it('falls back to pt-BR for missing or invalid stored values', () => {
    expect(resolveLocale(null)).toBe('pt-BR');
    expect(resolveLocale('fr')).toBe('pt-BR');
    expect(resolveLocale('en')).toBe('en');
  });
});

describe('dictionaries', () => {
  const reference = leaves(DICTIONARIES['pt-BR']);
  for (const locale of SUPPORTED_LOCALES) {
    const dict = leaves(DICTIONARIES[locale]);
    it(`${locale} has exactly the same keys as pt-BR`, () => {
      expect(Object.keys(dict).sort()).toEqual(Object.keys(reference).sort());
    });
    it(`${locale} has no empty strings and matching placeholders`, () => {
      for (const [key, text] of Object.entries(dict)) {
        expect(text.trim(), key).not.toBe('');
        expect(placeholders(text), key).toEqual(placeholders(reference[key] ?? ''));
      }
    });
  }
  it('does not translate the product name', () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(translate(locale, 'home.adminIntro')).toContain('Zap Pro Connect');
    }
  });
});

describe('translate', () => {
  it('looks up nested keys and interpolates parameters', () => {
    expect(lookup(DICTIONARIES.en, 'auth.login.title')).toBe('Sign in');
    expect(translate('es', 'home.greeting', { name: 'Ana' })).toBe('Hola, Ana');
    expect(interpolate('{a} {missing}', { a: 1 })).toBe('1 {missing}');
  });
});

describe('locale-aware formatting', () => {
  const date = new Date(Date.UTC(2026, 11, 4, 15, 30));
  it('formats numbers per locale', () => {
    expect(formatNumber('pt-BR', 1234.5)).toBe('1.234,5');
    expect(formatNumber('en', 1234.5)).toBe('1,234.5');
    expect(formatNumber('es', 12345.5)).toBe('12.345,5');
  });
  it('formats dates per locale', () => {
    expect(formatDateTime('pt-BR', date)).toMatch(/dez\.? de 2026/);
    expect(formatDateTime('en', date)).toMatch(/Dec 4, 2026/);
    expect(formatDateTime('es', date)).toMatch(/dic\.? 2026/);
  });
});
