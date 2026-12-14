/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier:
 *   GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later),
 *   as published by the Free Software Foundation.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

/**
 * V2 token contrast gate: every text/background token pair must meet
 * WCAG AA (≥4.5:1 text, ≥3:1 UI boundaries) in all three built-in themes
 * (Light, Dark, Warm Notebook). Resolves the CSS cascade itself —
 * notebook only overrides a subset, so light values cascade through.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const css = read('packages/desktop/src/renderer/styles/themes/default-color-scheme.css');
const arco = read('packages/desktop/src/renderer/styles/arco-override.css');

function luminance(hex: string): number {
  const rgb = [...hex.replace('#', '').match(/../g)!].map((h) => {
    const v = parseInt(h, 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [Math.max(luminance(a), luminance(b)), Math.min(luminance(a), luminance(b))];
  return (hi + 0.05) / (lo + 0.05);
}
const isHex = (v?: string): v is string => !!v && /^#[0-9a-fA-F]{6}$/.test(v.trim());

/** Extract `--name: value` declarations from every block in a file. */
function declarations(source: string): Array<[string, string]> {
  return [...source.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()] as [string, string]);
}

/** Split default-color-scheme.css into light / dark / notebook declaration maps. */
function themeMaps() {
  const lightStart = css.indexOf(':root,');
  const darkStart = css.indexOf("[data-theme='dark']");
  const notebookStart = css.indexOf("[data-theme-id='notebook']");
  const slice = (a: number, b: number) => new Map(declarations(css.slice(a, b < 0 ? undefined : b)));
  const light = slice(lightStart, darkStart);
  const dark = new Map([...light, ...slice(darkStart, notebookStart)]);
  const notebook = new Map([...light, ...slice(notebookStart, -1)]);
  // Arco light block carries the filled-primary scale; fold --arcoblue-6 in.
  const arcoLight = new Map(
    declarations(arco.slice(arco.indexOf("html[data-theme='light']"), arco.indexOf('notebook')))
  );
  const toHex = (rgb: string) =>
    `#${rgb
      .split(',')
      .map((n) => Number(n).toString(16).padStart(2, '0'))
      .join('')}`;
  if (arcoLight.get('--arcoblue-6')) light.set('--primary', toHex(arcoLight.get('--arcoblue-6')!));
  notebook.set('--primary', '#b35917');
  // Dark tokens alias through var() chains (e.g. --accent: var(--primary)).
  // Chase them to literals so contrast math sees real hex values.
  const resolveVars = (map: Map<string, string>) => {
    for (const [name, value] of map) {
      let v = value;
      let depth = 0;
      let m: RegExpExecArray | null;
      while ((m = /var\((--[\w-]+)\)/.exec(v)) && depth++ < 10) {
        const inner = map.get(m[1]);
        if (!inner) break;
        v = v.replace(m[0], inner);
      }
      if (v !== value) map.set(name, v.trim());
    }
  };
  resolveVars(light);
  resolveVars(dark);
  resolveVars(notebook);
  return { light, dark, notebook };
}

const THEMES = themeMaps();
const TEXT_ON_SURFACE: Array<[string, string[]]> = [
  ['--text-primary', ['--bg-base', '--bg-1', '--bg-2']],
  ['--text-secondary', ['--bg-base', '--bg-1', '--bg-2']],
  ['--text-tertiary', ['--bg-base', '--bg-1']],
  ['--accent', ['--bg-base', '--bg-1']],
  ['--success-text', ['--bg-base', '--bg-1']],
  ['--warning-text', ['--bg-base', '--bg-1']],
  ['--danger-text', ['--bg-base', '--bg-1']],
  ['--info-text', ['--bg-base', '--bg-1']],
];
// --border-strong is the V2 "meaningful boundary" token (control outlines,
// focus/selection edges) and must clear 3:1. --border-subtle is a decorative
// divider and is intentionally exempt from the 3:1 rule.
const BOUNDARIES: Array<[string, string[]]> = [['--border-strong', ['--bg-base', '--bg-1']]];

describe('V2 token contrast (WCAG AA, all themes)', () => {
  for (const [theme, map] of Object.entries(THEMES)) {
    it(`${theme}: text tokens ≥4.5:1 on their surfaces`, () => {
      const failures: string[] = [];
      for (const [fg, bgs] of TEXT_ON_SURFACE) {
        const fgVal = map.get(fg);
        if (!isHex(fgVal)) {
          failures.push(`${fg}=${fgVal ?? 'missing'} (not a hex token)`);
          continue;
        }
        for (const bg of bgs) {
          const bgVal = map.get(bg);
          if (!isHex(bgVal)) continue;
          const ratio = contrast(fgVal, bgVal);
          if (ratio < 4.5) failures.push(`${fg} ${fgVal} on ${bg} ${bgVal} = ${ratio.toFixed(2)}:1`);
        }
      }
      expect(failures, failures.join('\n')).toEqual([]);
    });
    it(`${theme}: boundaries ≥3:1, filled accent text ≥4.5:1`, () => {
      const failures: string[] = [];
      for (const [fg, bgs] of BOUNDARIES) {
        const fgVal = map.get(fg);
        if (!isHex(fgVal)) continue;
        for (const bg of bgs) {
          const bgVal = map.get(bg);
          if (!isHex(bgVal)) continue;
          const ratio = contrast(fgVal, bgVal);
          if (ratio < 3) failures.push(`${fg} ${fgVal} on ${bg} ${bgVal} = ${ratio.toFixed(2)}:1`);
        }
      }
      const accent = map.get('--accent');
      const accentText = map.get('--accent-text');
      if (isHex(accent) && isHex(accentText)) {
        const ratio = contrast(accent, accentText);
        if (ratio < 4.5) failures.push(`--accent-text ${accentText} on --accent ${accent} = ${ratio.toFixed(2)}:1`);
      }
      expect(failures, failures.join('\n')).toEqual([]);
    });
  }

  it('light accent is darker than dark accent (no washed-out light green)', () => {
    const lum = (h: string) => luminance(h);
    expect(lum(THEMES.light.get('--accent')!)).toBeLessThan(lum(THEMES.dark.get('--accent')!));
  });
});
