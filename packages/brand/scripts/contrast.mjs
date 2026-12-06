#!/usr/bin/env node
// WCAG 2.x contrast check for @ubay/brand text/background pairs.
// Parses tokens.css (light = first :root block, dark = :root[data-theme="dark"] block).
// Usage: node packages/brand/scripts/contrast.mjs [--md]
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const css = readFileSync(fileURLToPath(new URL('../tokens.css', import.meta.url)), 'utf8');
const block = (re) => { const m = css.match(re); if (!m) throw new Error('block not found ' + re); return m[1]; };
const parse = (s) => Object.fromEntries([...s.matchAll(/--ubay-color-([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1], m[2]]));
const light = parse(block(/^:root\s*\{([\s\S]*?)\n\}/m));
const dark = { ...light, ...parse(block(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/)) };

const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// [fg, bg, required, note]  4.5 = normal text, 3 = large text / UI component (non-text)
const pairs = [
  ['text', 'bg', 4.5, 'body on page'],
  ['text', 'surface', 4.5, 'body on card'],
  ['text-muted', 'bg', 4.5, 'secondary on page'],
  ['text-muted', 'surface', 4.5, 'secondary on card'],
  ['text-muted', 'surface-sunken', 4.5, 'read-only field'],
  ['text-subtle', 'surface', 4.5, 'placeholder on input'],
  ['primary', 'surface', 4.5, 'link / ghost button'],
  ['primary', 'bg', 4.5, 'link on page'],
  ['on-primary', 'primary', 4.5, 'primary button label'],
  ['on-primary', 'primary-hover', 4.5, 'primary button hover'],
  ['primary', 'primary-subtle', 4.5, 'ghost button hover'],
  ['text', 'primary-subtle', 4.5, 'selected row'],
  ['success', 'surface', 4.5, 'success text'],
  ['success', 'success-bg', 4.5, 'badge paid'],
  ['warning', 'surface', 4.5, 'warning text'],
  ['warning', 'warning-bg', 4.5, 'badge confirming'],
  ['danger', 'surface', 4.5, 'error text'],
  ['danger', 'danger-bg', 4.5, 'badge review/failed'],
  ['info', 'info-bg', 4.5, 'badge awaiting'],
  ['neutral', 'neutral-bg', 4.5, 'badge expired'],
  ['text-muted', 'neutral-bg', 4.5, 'disabled button label'],
  ['text', 'success-bg', 4.5, 'alert success'],
  ['text', 'warning-bg', 4.5, 'alert warning'],
  ['text', 'danger-bg', 4.5, 'alert danger'],
  ['text', 'info-bg', 4.5, 'alert info'],
  ['testnet-text', 'testnet-bg', 4.5, 'testnet banner'],
  ['border-strong', 'surface', 3, 'input border (non-text)'],
  ['primary', 'surface', 3, 'focus ring (non-text)'],
];
const danger = { light: ['#ffffff', light.danger], dark: ['#1a0707', dark.danger] };

const rows = [];
for (const [theme, t] of [['light', light], ['dark', dark]]) {
  for (const [fg, bg, req, note] of pairs) {
    const r = ratio(t[fg], t[bg]);
    rows.push({ theme, fg, bg, fgHex: t[fg], bgHex: t[bg], ratio: r, req, pass: r >= req, note });
  }
  const [fgx, bgx] = danger[theme];
  const r = ratio(fgx, bgx);
  rows.push({ theme, fg: '(button)', bg: 'danger', fgHex: fgx, bgHex: bgx, ratio: r, req: 4.5, pass: r >= 4.5, note: 'danger button label' });
}

const md = process.argv.includes('--md');
if (md) {
  console.log('| Theme | Foreground | Background | Ratio | Needs | Result | Use |');
  console.log('|---|---|---|---|---|---|---|');
  for (const x of rows) console.log(`| ${x.theme} | ${x.fg} \`${x.fgHex}\` | ${x.bg} \`${x.bgHex}\` | ${x.ratio.toFixed(2)}:1 | ${x.req}:1 | ${x.pass ? 'PASS' : '**FAIL**'} | ${x.note} |`);
} else {
  for (const x of rows) console.log(`${x.pass ? 'PASS' : 'FAIL'}  ${x.theme.padEnd(5)} ${x.ratio.toFixed(2).padStart(6)}:1 (>=${x.req})  ${x.fg} on ${x.bg}  — ${x.note}`);
}
const fails = rows.filter((x) => !x.pass);
if (!md) console.log(`\n${rows.length - fails.length}/${rows.length} pairs pass.`);
process.exitCode = fails.length ? 1 : 0;
