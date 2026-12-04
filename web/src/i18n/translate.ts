import type { Locale } from './locales';
import ptBR, { type Messages } from './messages/pt-BR';
import en from './messages/en';
import es from './messages/es';

export const DICTIONARIES: Record<Locale, Messages> = { 'pt-BR': ptBR, en, es };

type Leaves<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];

/** Every valid translation key, e.g. 'auth.login.title'. Typos are compile errors. */
export type MessageKey = Leaves<Messages>;
export type MessageParams = Record<string, string | number>;

export function lookup(messages: Messages, key: string): string | undefined {
  let node: unknown = messages;
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/** Replaces {name} placeholders. Unknown placeholders are left visible to surface bugs. */
export function interpolate(template: string, params?: MessageParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

export function translate(locale: Locale, key: MessageKey, params?: MessageParams): string {
  const text = lookup(DICTIONARIES[locale], key) ?? lookup(DICTIONARIES['pt-BR'], key) ?? key;
  return interpolate(text, params);
}

export function formatDateTime(locale: Locale, value: Date | string | number): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(value),
  );
}

export function formatNumber(locale: Locale, value: number): string {
  return new Intl.NumberFormat(locale).format(value);
}
