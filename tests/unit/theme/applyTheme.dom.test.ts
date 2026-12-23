import { describe, it, expect, beforeEach } from 'vitest';
import { applyTheme } from '@/renderer/utils/theme/applyTheme';
import { BUILTIN_THEMES } from '@/renderer/theme/builtinThemes';
import { NOTEBOOK_THEME_ID, SHIRAJ_GLASS_SKY_THEME_ID } from '@/common/theme/constants';
import { isThemeTokenKey } from '@/common/theme/tokenContract';
import type { Theme } from '@/common/theme/types';

const base = { builtin: true, created_at: 0, updated_at: 0 };

beforeEach(() => {
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-theme-id');
  document.documentElement.classList.remove('theme-crossfade');
  document.body.removeAttribute('arco-theme');
  document.getElementById('theme-tokens')?.remove();
  document.getElementById('theme-decoration')?.remove();
});

describe('applyTheme', () => {
  it('sets appearance and theme-id attributes', () => {
    applyTheme({ ...base, id: 'dark', name: 'Dark', appearance: 'dark' } as Theme);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme-id')).toBe('dark');
    expect(document.body.getAttribute('arco-theme')).toBe('dark');
  });
  it('defers arco-theme (does not silently skip) when body is not ready, then converges on DOMContentLoaded', () => {
    // jsdom always has a body, so simulate early boot (readyState === 'loading')
    // where documentElement exists but body is null. The old `root.body?.setAttribute`
    // would silently skip arco-theme here, leaving data-theme dark and Arco light.
    const realBody = document.body;
    let bodyReady = false;
    Object.defineProperty(document, 'body', {
      configurable: true,
      get: () => (bodyReady ? realBody : null),
    });
    try {
      realBody.removeAttribute('arco-theme');
      document.documentElement.removeAttribute('data-theme');

      applyTheme({ ...base, id: 'dark', name: 'Dark', appearance: 'dark' } as Theme, document);

      // data-theme lands immediately (documentElement always exists)...
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
      // ...but arco-theme must be deferred, NOT lost. If the fix regressed to the
      // old silent-skip, no listener is registered and this attribute stays null
      // forever — the assertions below then fail (this is a real no-op guard).
      expect(realBody.getAttribute('arco-theme')).toBeNull();

      bodyReady = true;
      document.dispatchEvent(new Event('DOMContentLoaded'));

      // Both attributes now converge — no silent dark/light split.
      expect(realBody.getAttribute('arco-theme')).toBe('dark');
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    } finally {
      // Restore jsdom's native body getter for the remaining tests.
      Reflect.deleteProperty(document, 'body');
    }
  });
  it('injects decoration css when present and removes when absent', () => {
    applyTheme({ ...base, id: 'hk', name: 'HK', appearance: 'light', css: 'body{color:red}' } as Theme);
    expect(document.getElementById('theme-decoration')?.textContent).toContain('color:red');
    applyTheme({ ...base, id: 'light', name: 'Light', appearance: 'light' } as Theme);
    expect(document.getElementById('theme-decoration')).toBeNull();
  });
  it('writes tokens to a :root style block when present', () => {
    applyTheme({ ...base, id: 't', name: 'T', appearance: 'light', tokens: { '--primary': '#abc' } } as Theme);
    expect(document.getElementById('theme-tokens')?.textContent).toContain('--primary: #abc');
  });
  it('injects layered light/dark tokens under :root[data-theme] and removes them when absent', () => {
    applyTheme({
      ...base,
      id: 'layered',
      name: 'Layered',
      appearance: 'light',
      tokens: { light: { '--primary': '#0a7ea4' }, dark: { '--primary': '#38bdf8' } },
    } as Theme);
    const css = document.getElementById('theme-tokens')?.textContent ?? '';
    expect(css).toContain(":root[data-theme='light']");
    expect(css).toContain('--primary: #0a7ea4');
    expect(css).toContain(":root[data-theme='dark']");
    expect(css).toContain('--primary: #38bdf8');

    // Switching to a theme without tokens must clear the block.
    applyTheme({ ...base, id: 'light', name: 'Light', appearance: 'light' } as Theme);
    expect(document.getElementById('theme-tokens')).toBeNull();
  });

  it('ships Warm Notebook builtin theme with light appearance and valid contract tokens', () => {
    const notebook = BUILTIN_THEMES.find((t) => t.id === NOTEBOOK_THEME_ID);
    expect(notebook).toBeDefined();
    expect(notebook?.appearance).toBe('light');

    const lightTokens = notebook?.tokens && 'light' in notebook.tokens ? notebook.tokens.light : undefined;
    expect(lightTokens).toBeDefined();
    for (const key of Object.keys(lightTokens ?? {})) {
      expect(isThemeTokenKey(key)).toBe(true);
    }

    if (notebook) {
      applyTheme(notebook);
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
      expect(document.documentElement.getAttribute('data-theme-id')).toBe(NOTEBOOK_THEME_ID);
      expect(document.body.getAttribute('arco-theme')).toBe('light');
      expect(document.getElementById('theme-tokens')?.textContent).toContain('--bg-base: #faf5eb');
    }
  });

  it('ships Shiraj Agent: Glass Sky builtin theme with light appearance, preview cover, and decoration css', () => {
    const glassSky = BUILTIN_THEMES.find((t) => t.id === SHIRAJ_GLASS_SKY_THEME_ID);
    expect(glassSky).toBeDefined();
    expect(glassSky?.name).toBe('Shiraj Agent: Glass Sky');
    expect(glassSky?.appearance).toBe('light');
    expect(glassSky?.builtin).toBe(true);
    expect(glassSky?.cover).toBeTruthy();
    expect(glassSky?.css).toContain('Shiraj Agent: Glass Sky');

    if (glassSky) {
      applyTheme(glassSky);
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
      expect(document.documentElement.getAttribute('data-theme-id')).toBe(SHIRAJ_GLASS_SKY_THEME_ID);
      expect(document.body.getAttribute('arco-theme')).toBe('light');
      const decorationCss = document.getElementById('theme-decoration')?.textContent ?? '';
      expect(decorationCss).toContain('--primary: #2450c8 !important');
      expect(decorationCss).toContain('--color-bg-popup: #f8faff !important');
      expect(decorationCss).toContain('--aion-overlay-bg: var(--color-bg-popup) !important');
      expect(decorationCss).toContain('backdrop-filter: blur(22px) saturate(140%) !important');
      expect(decorationCss).toContain('[data-project-panel-host]');
      expect(decorationCss).toContain('#main-content > .bg-1');
      expect(decorationCss).toContain('.chat-composer-shell');
      expect(decorationCss).toContain('data:image/jpeg;base64,');
    }
  });
});
