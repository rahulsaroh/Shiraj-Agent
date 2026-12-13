/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// tests/unit/design → repo root is four levels up on POSIX; on Windows the
// space in the working dir is preserved by __dirname, so resolve from cwd.
const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('motion tokens (V6)', () => {
  const arco = read('packages/desktop/src/renderer/styles/arco-override.css');

  it('defines fast/base/slow motion tokens with one easing curve', () => {
    expect(arco).toContain('--motion-fast: 120ms');
    expect(arco).toContain('--motion-base: 180ms');
    expect(arco).toContain('--motion-slow: 260ms');
    expect(arco).toMatch(/--motion-ease:\s*cubic-bezier\(/);
  });

  it('gates all animation/transition behind prefers-reduced-motion', () => {
    expect(arco).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    const block = arco.slice(arco.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(block).toContain('animation-duration: 0.01ms !important');
    expect(block).toContain('transition-duration: 0.01ms !important');
  });

  it('declares no motion duration longer than 300ms in the token set', () => {
    const durations = [...arco.matchAll(/--motion-\w+:\s*(\d+)ms/g)].map((m) => Number(m[1]));
    expect(durations.length).toBeGreaterThanOrEqual(3);
    for (const d of durations) expect(d).toBeLessThanOrEqual(300);
  });

  it('crossfades theme switches and disables the crossfade under reduced motion', () => {
    expect(arco).toMatch(/html\.theme-crossfade[^{]*\{[^}]*transition:[^}]*var\(--motion-slow\)/s);
    const reducedIdx = arco.indexOf('@media (prefers-reduced-motion: reduce)');
    expect(reducedIdx).toBeGreaterThan(-1);
    expect(arco.slice(reducedIdx)).toMatch(/html\.theme-crossfade[^{]*\{[^}]*transition:\s*none !important/s);
  });

  it('scopes Arco popup and toast open animations to motion tokens', () => {
    expect(arco).toMatch(/\.arco-trigger-popup,\s*\.arco-message\s*\{[^}]*animation-duration:\s*var\(--motion-base\)/s);
  });
});

describe('message appear animation (V6)', () => {
  const layout = read('packages/desktop/src/renderer/styles/layout.css');

  it('animates .message-item with a fade + 4px rise on the token scale', () => {
    expect(layout).toMatch(/@keyframes message-appear\s*\{[^}]*translateY\(4px\)[^}]*\}/s);
    expect(layout).toMatch(
      /\.message-item\s*\{[^}]*animation:\s*message-appear var\(--motion-base\) var\(--motion-ease\)/s
    );
  });

  it('never animates layout on initial load (.no-motion suppresses it)', () => {
    expect(layout).toMatch(/\.no-motion \.message-item\s*\{\s*animation:\s*none;?\s*\}/);
  });

  it('has a reduced-motion override that keeps opacity-only (no rise)', () => {
    const reducedIdx = layout.indexOf('@media (prefers-reduced-motion: reduce)');
    expect(reducedIdx).toBeGreaterThan(-1);
    expect(layout.slice(reducedIdx)).toMatch(/\.message-item\s*\{[^}]*animation-name:\s*message-appear-fade/s);
    expect(layout).toMatch(/@keyframes message-appear-fade\s*\{\s*from\s*\{\s*opacity:\s*0;?\s*\}/);
  });
});

describe('reduced-motion coverage for animated classes (V6)', () => {
  // Every style file in scope that declares animated classes must also carry a
  // prefers-reduced-motion gate — arco-override.css additionally zeroes all
  // durations globally, which covers every other file at runtime.
  const styleFiles = [
    'packages/desktop/src/renderer/styles/layout.css',
    'packages/desktop/src/renderer/styles/arco-override.css',
    'packages/desktop/src/renderer/components/layout/Sider/Sider.module.css',
  ];

  it('each file with animated classes has a reduced-motion gate', () => {
    for (const file of styleFiles) {
      const css = read(file);
      const animated = /(?:^|\})\s*(\.[\w-]+)\s*\{[^}]*?(?:animation|transition)\s*:/g;
      const animatedClasses = new Set([...css.matchAll(animated)].map((m) => m[1]));
      if (animatedClasses.size === 0) continue;
      expect(css, `${file} has animated classes but no reduced-motion gate`).toMatch(
        /@media \(prefers-reduced-motion: reduce\)/
      );
    }
  });

  it('arco-override.css globally zeroes animation/transition durations under reduced motion', () => {
    const arco = read('packages/desktop/src/renderer/styles/arco-override.css');
    const idx = arco.indexOf('@media (prefers-reduced-motion: reduce)');
    const block = arco.slice(idx);
    expect(block).toMatch(/animation-duration:\s*0\.01ms !important/);
    expect(block).toMatch(/transition-duration:\s*0\.01ms !important/);
  });
});

describe('global focus ring (V4)', () => {
  it('defines a 2px accent :focus-visible outline that is never removed', () => {
    const arco = read('packages/desktop/src/renderer/styles/arco-override.css');
    expect(arco).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--primary\)/);
  });
});

describe('filter chip states (V1)', () => {
  it('has resting, hover, selected and focus-visible rules', () => {
    const layout = read('packages/desktop/src/renderer/styles/layout.css');
    expect(layout).toContain('.chat-filter-chip {');
    expect(layout).toContain('.chat-filter-chip:hover');
    expect(layout).toContain(".chat-filter-chip[aria-pressed='true']");
    expect(layout).toContain('.chat-filter-chip:focus-visible');
  });
});
