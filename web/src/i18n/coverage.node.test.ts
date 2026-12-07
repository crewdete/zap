/**
 * i18n coverage (docs/I18N.md § Coverage). Key parity and placeholders are checked in
 * i18n.test.ts; this file checks what parity cannot see:
 *  1. every literal key used in code — t('a.b') — exists in the dictionaries;
 *  2. no user-visible text is hard-coded in components (JSX text, aria-label, placeholder,
 *     title, alt attributes);
 *  3. en and es are translated: a value identical to pt-BR must be on the allowlist below.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { DICTIONARIES } from './translate';

const SRC = fileURLToPath(new URL('..', import.meta.url));

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !full.includes('/messages/'))
      out.push(full);
  }
  return out;
}

function leaves(obj: unknown, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out[key] = v;
    else Object.assign(out, leaves(v, key));
  }
  return out;
}

const strip = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const files = sourceFiles(SRC);
const pt = leaves(DICTIONARIES['pt-BR']);

// Text that is not language: product name, language codes, units and symbols.
const NOT_LANGUAGE = new Set(['Zap Pro Connect', 'ZAP PRO | CONNECT', 'PT', 'EN', 'ES']);

// Domain terms kept in Portuguese on purpose in every language (docs/I18N.md), and
// language-neutral labels. Anything else identical to pt-BR in en is a forgotten translation.
const SAME_IN_TRANSLATION = new Set<string>([
  'CIENTE',
  'DEMO',
  'ADM',
  'QR',
  'Code',
  'Codes',
  's',
  'Total',
  'Zap',
  'Pro',
  'Connect',
  'min',
  'd',
  'h',
  'n',
]);
// Words left after removing {placeholders} and punctuation.
const words = (text: string) =>
  text
    .replace(/\{\w+\}/g, ' ')
    .split(/[^\p{L}]+/u)
    .filter((w) => w.length > 0 && !SAME_IN_TRANSLATION.has(w));

describe('i18n coverage', () => {
  it('every literal t("…") key used in code exists', () => {
    const missing: string[] = [];
    for (const file of files) {
      for (const m of strip(readFileSync(file, 'utf8')).matchAll(
        /\bt\(\s*'([a-zA-Z][\w]*(?:\.[\w]+)+)'/g,
      )) {
        if (!(m[1]! in pt)) missing.push(`${relative(SRC, file)}: ${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('no user-visible text is hard-coded in components', () => {
    const found: string[] = [];
    const ATTRS = new Set(['aria-label', 'placeholder', 'title', 'alt']);
    for (const file of files.filter((f) => f.endsWith('.tsx'))) {
      const rel = relative(SRC, file);
      const sf = ts.createSourceFile(
        file,
        readFileSync(file, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      );
      const visit = (node: ts.Node) => {
        if (ts.isJsxText(node)) {
          const text = node.text.replace(/\s+/g, ' ').trim();
          if (/\p{L}{2,}/u.test(text) && !NOT_LANGUAGE.has(text)) found.push(`${rel}: "${text}"`);
        } else if (
          ts.isJsxAttribute(node) &&
          ATTRS.has(node.name.getText(sf)) &&
          node.initializer &&
          ts.isStringLiteral(node.initializer)
        ) {
          const text = node.initializer.text;
          if (/\p{L}{2,}/u.test(text) && !NOT_LANGUAGE.has(text))
            found.push(`${rel}: ${node.name.getText(sf)}="${text}"`);
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    expect(found).toEqual([]);
  });

  // Spanish shares many words with Portuguese (Cancelar, Ambiente…), so the copy check is
  // made on English, where an identical sentence means the text was never translated.
  it('en values are translated (not copies of pt-BR)', () => {
    const en = leaves(DICTIONARIES.en);
    const copies = Object.entries(en)
      .filter(([key, text]) => text === pt[key] && words(text).length > 0)
      .map(([key, text]) => `${key}: ${text}`);
    expect(copies).toEqual([]);
  });
});
