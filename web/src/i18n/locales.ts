/** Supported interface languages (docs/I18N.md). pt-BR is the default (BR-51). */
export const SUPPORTED_LOCALES = ['pt-BR', 'en', 'es'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'pt-BR';

/** Language names shown in the selector, each in its own language. */
export const LOCALE_NAMES: Record<Locale, string> = {
  'pt-BR': 'Português',
  en: 'English',
  es: 'Español',
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/** Any unknown/invalid value falls back to the default; browser language is deliberately ignored. */
export function resolveLocale(value: unknown): Locale {
  return isLocale(value) ? value : DEFAULT_LOCALE;
}

/** Device-level preference (used before login). Per-user preference lives in profiles.preferred_locale. */
export const LOCALE_STORAGE_KEY = 'zpc.locale';
