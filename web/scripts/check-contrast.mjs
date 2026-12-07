#!/usr/bin/env node
/**
 * WCAG 2.1 AA contrast check of the colour tokens, light and dark (docs/DESIGN_SYSTEM.md).
 * Reads src/styles/tokens.css: the base :root block (light) and the :root[data-theme='dark']
 * block (dark = light overridden). Text pairs need 4.5:1; non-text UI (focus ring, control
 * borders, solid status dots) needs 3:1. Exit code 1 on any failure.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const css = readFileSync(
  fileURLToPath(new URL('../src/styles/tokens.css', import.meta.url)),
  'utf8',
);
const block = (selector) => {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`missing ${selector}`);
  const open = css.indexOf('{', start);
  return css.slice(open + 1, css.indexOf('}', open));
};
const vars = (text) =>
  Object.fromEntries(
    [...text.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1], m[2]]),
  );
const light = vars(block(':root {'));
const dark = { ...light, ...vars(block(":root[data-theme='dark'] {")) };

// The media-query copy must equal the explicit dark block.
const media = css.slice(css.indexOf('@media (prefers-color-scheme: dark)'));
const mediaVars = vars(media);
const darkOnly = vars(block(":root[data-theme='dark'] {"));
const drift = Object.keys(darkOnly).filter((k) => mediaVars[k] !== darkOnly[k]);

function lum(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

const TEXT = 4.5;
const UI = 3;
const pairs = [];
for (const fg of ['text', 'text-secondary', 'text-tertiary'])
  for (const bg of ['bg', 'surface', 'surface-muted']) pairs.push([fg, bg, TEXT]);
for (const hue of ['orange-600', 'green-700', 'blue-700', 'red-700', 'violet-700']) {
  const tint = hue.replace(/-\d+$/, '-50');
  pairs.push([hue, 'surface', TEXT], [hue, 'bg', TEXT], [hue, tint, TEXT]);
}
for (const solid of [
  'orange-solid',
  'orange-solid-hover',
  'green-solid',
  'red-solid',
  'red-solid-hover',
  'blue-solid',
  'violet-solid',
])
  pairs.push(['on-solid', solid, TEXT]);
pairs.push(['inverse-text', 'inverse-bg', TEXT]);
pairs.push(['focus', 'bg', UI], ['focus', 'surface', UI], ['border-strong', 'surface', UI]);
for (const solid of ['orange-solid', 'green-solid', 'red-solid', 'blue-solid'])
  pairs.push([solid, 'surface', UI]);

let failed = drift.length > 0;
if (drift.length)
  console.error(`Dark media-query block differs from data-theme block: ${drift.join(', ')}`);
for (const [name, theme] of [
  ['light', light],
  ['dark', dark],
]) {
  for (const [fg, bg, min] of pairs) {
    const r = ratio(theme[`color-${fg}`], theme[`color-${bg}`]);
    if (r < min) {
      failed = true;
      console.error(`FAIL ${name}: --color-${fg} on --color-${bg} = ${r.toFixed(2)} (< ${min})`);
    }
  }
}
if (failed) process.exit(1);
console.log(`Contrast: ${pairs.length * 2} token pairs meet WCAG AA in light and dark.`);
