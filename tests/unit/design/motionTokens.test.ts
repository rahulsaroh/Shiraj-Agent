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
