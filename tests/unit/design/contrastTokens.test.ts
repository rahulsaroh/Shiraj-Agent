/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * V7 contrast audit: parses the design-token CSS (+ notebook inline tokens)
 * and asserts WCAG 2.1 contrast for text/background pairs in all 3 builtin
 * themes. Disabled text is WCAG-exempt but reported here (floor assertion
 * only) so it cannot silently regress to invisible.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), 'utf8');

type Rgb = [number, number, number];

function parseHex(hex: string): Rgb {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`Unsupported color: ${hex}`);
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function srgbChannel(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance([r, g, b]: Rgb): number {
  return 0.2126 * srgbChannel(r) + 0.7152 * srgbChannel(g) + 0.0722 * srgbChannel(b);
}

function contrast(fg: Rgb, bg: Rgb): number {
  const [hi, lo] = luminance(fg) >= luminance(bg) ? [luminance(fg), luminance(bg)] : [luminance(bg), luminance(fg)];
  return (hi + 0.05) / (lo + 0.05);
}

/** Extract `--name: value` pairs from one CSS block. */
function blockTokens(css: string, selectorStart: string): Map<string, string> {
  const start = css.indexOf(selectorStart);
  if (start === -1) throw new Error(`Selector not found: ${selectorStart}`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('\n}', open);
  const body = css.slice(open + 1, close);
  const tokens = new Map<string, string>();
  for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    tokens.set(m[1], m[2].trim());
  }
  return tokens;
}

/** Flat hex overrides from the notebook inline token block. */
function notebookTokensFromTs(): Map<string, string> {
  const ts = read('packages/desktop/src/renderer/theme/builtinThemes.ts');
  const tokens = new Map<string, string>();
  for (const m of ts.matchAll(/'(--[\w-]+)':\s*'(#[0-9a-f]{6})'/gi)) {
    tokens.set(m[1], m[2]);
  }
  return tokens;
}

function resolve(tokens: Map<string, string>, name: string): Rgb {
  let value = tokens.get(name);
  if (!value) throw new Error(`Token missing: ${name}`);
  // Chase var() aliases (dark tokens now alias, e.g. --accent: var(--primary)).
  let depth = 0;
  let m: RegExpExecArray | null;
  while ((m = /var\((--[\w-]+)\)/.exec(value)) && depth++ < 10) {
    const inner = tokens.get(m[1]);
    if (!inner) break;
    value = value.replace(m[0], inner);
  }
  return parseHex(value);
}

const css = read('packages/desktop/src/renderer/styles/themes/default-color-scheme.css');
const lightTokens = blockTokens(css, ':root,');
const darkTokens = blockTokens(css, "[data-theme='dark']");
const notebookCssTokens = blockTokens(css, "[data-theme-id='notebook']");
// Notebook = light tokens overridden by the CSS notebook block, then by the
// inline tokens from builtinThemes.ts (applied last at runtime).
const notebookTokens = new Map([...lightTokens, ...notebookCssTokens, ...notebookTokensFromTs()]);

const THEMES: Array<{ name: string; tokens: Map<string, string> }> = [
  { name: 'light', tokens: lightTokens },
  { name: 'dark', tokens: darkTokens },
  { name: 'notebook', tokens: notebookTokens },
];

/** [fgToken, bgToken, minRatio, label] — text pairs that must pass WCAG AA. */
const AA_PAIRS: Array<[string, string, number, string]> = [
  ['--text-primary', '--bg-base', 7, 'primary text on base'],
  ['--text-primary', '--surface-1', 7, 'primary text on surface-1'],
  ['--text-secondary', '--bg-base', 4.5, 'secondary text on base'],
  ['--text-secondary', '--surface-1', 4.5, 'secondary text on surface-1'],
  ['--text-tertiary', '--bg-base', 4.5, 'tertiary text on base'],
  ['--success-text', '--bg-base', 4.5, 'success text on base'],
  ['--warning-text', '--bg-base', 4.5, 'warning text on base'],
  ['--danger-text', '--bg-base', 4.5, 'danger text on base'],
  ['--accent-text', '--accent', 4.5, 'accent label on filled accent'],
  ['--text-primary', '--message-user-bg', 4.5, 'primary text on user-message bg'],
  // Placeholder color is mapped to --text-secondary in arco-override.css,
  // so it inherits the secondary-text guarantee above; assert explicitly.
  ['--text-secondary', '--fill', 4.5, 'placeholder (secondary) on input fill'],
];

describe('contrast tokens (V7 audit)', () => {
  for (const theme of THEMES) {
    describe(theme.name, () => {
      for (const [fg, bg, min, label] of AA_PAIRS) {
        it(`${label} >= ${min}:1`, () => {
          const ratio = contrast(resolve(theme.tokens, fg), resolve(theme.tokens, bg));
          // eslint-disable-next-line no-console
          console.log(`[contrast] ${theme.name} ${label}: ${ratio.toFixed(2)}:1 (min ${min}:1)`);
          expect(ratio, `${theme.name} ${label}`).toBeGreaterThanOrEqual(min);
        });
      }

      it('UI boundary --border-strong vs --bg-base >= 3:1', () => {
        const ratio = contrast(resolve(theme.tokens, '--border-strong'), resolve(theme.tokens, '--bg-base'));
        // eslint-disable-next-line no-console
        console.log(`[contrast] ${theme.name} border-strong on bg-base: ${ratio.toFixed(2)}:1 (min 3:1)`);
        expect(ratio).toBeGreaterThanOrEqual(3);
      });

      it('reports disabled text contrast (WCAG-exempt, floor 1.5:1)', () => {
        const ratio = contrast(resolve(theme.tokens, '--text-disabled'), resolve(theme.tokens, '--bg-base'));
        // eslint-disable-next-line no-console
        console.log(`[contrast] ${theme.name} DISABLED text on bg-base: ${ratio.toFixed(2)}:1 (exempt, floor 1.5:1)`);
        expect(ratio).toBeGreaterThanOrEqual(1.5);
      });
    });
  }
});
