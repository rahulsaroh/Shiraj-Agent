import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const arcoOverridePath = path.resolve(process.cwd(), 'packages/desktop/src/renderer/styles/arco-override.css');

const glassSkyPath = path.resolve(process.cwd(), 'packages/desktop/src/renderer/styles/themes/shiraj-glass-sky.css');

describe('Glass Sky popup readability', () => {
  it('uses an opaque popup surface for shared overlays and other Arco popups', () => {
    const css = fs.readFileSync(glassSkyPath, 'utf8');

    expect(css).toContain('--color-bg-popup: #f8faff;');
    expect(css).toContain('--aion-overlay-bg: var(--color-bg-popup);');
    expect(css).toMatch(
      /\.arco-modal-content,\s*\.arco-dropdown-menu,\s*\.arco-select-popup\s*\{\s*background: var\(--aion-overlay-bg\);/
    );
    expect(css).toContain('--bg-base: rgba(255, 255, 255, 0.42);');
  });
});

describe('arco tooltip and popover overlay styles', () => {
  it('defines shared light and dark overlay tokens for tooltip-like surfaces', () => {
    const css = fs.readFileSync(arcoOverridePath, 'utf8');

    expect(css).toContain('--aion-overlay-bg: var(--bg-base);');
    expect(css).toContain('--aion-overlay-text: var(--text-primary);');
    expect(css).toContain("body[arco-theme='dark'] {");
    expect(css).toContain('--aion-overlay-bg: var(--surface-3, #161b22);');
    expect(css).toContain('--aion-overlay-text: var(--text-primary, #f1f3f5);');
  });

  it('applies the shared overlay tokens to tooltip, popover, and popconfirm surfaces', () => {
    const css = fs.readFileSync(arcoOverridePath, 'utf8');

    expect(css).toContain('.arco-tooltip-content,');
    expect(css).toContain('.arco-popover-content,');
    expect(css).toContain('.arco-popconfirm-content {');
    expect(css).toContain('background: var(--aion-overlay-bg) !important;');
    expect(css).toContain('color: var(--aion-overlay-text) !important;');
    expect(css).toContain('border: 1px solid var(--aion-overlay-border) !important;');
    expect(css).toContain('.arco-trigger-arrow.arco-tooltip-arrow,');
    expect(css).toContain('.arco-popover-arrow.arco-trigger-arrow,');
    expect(css).toContain('.arco-popconfirm-arrow.arco-trigger-arrow {');
  });

  it('defines a dark-mode override selector that can beat preset-specific tooltip rules', () => {
    const css = fs.readFileSync(arcoOverridePath, 'utf8');

    expect(css).toContain("html[data-theme='dark'] body .arco-tooltip-content,");
    expect(css).toContain("html[data-theme='dark'] body .arco-popover-content,");
    expect(css).toContain("html[data-theme='dark'] body .arco-popconfirm-content,");
    expect(css).toContain("body[arco-theme='dark'] .arco-popconfirm-content {");
  });

  it('does not skin nested popover wrappers as a second surface', () => {
    const css = fs.readFileSync(arcoOverridePath, 'utf8');

    expect(css).not.toContain('.arco-popover-inner,');
    expect(css).not.toContain('.arco-tooltip-inner,');
  });
});
