/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Theme } from '@/common/theme/types';
import { LIGHT_THEME_ID, DARK_THEME_ID, NOTEBOOK_THEME_ID, SHIRAJ_GLASS_SKY_THEME_ID } from '@/common/theme/constants';
import { defaultThemeCover, shirajGlassSkyCover } from '@renderer/pages/settings/AppearanceSettings/themeCovers';
import shirajGlassSkyCss from '@renderer/styles/themes/shiraj-glass-sky.css?raw';

const T0 = 0;

// Official themes shipped built in: Light, Dark, Warm Notebook, Shiraj Agent: Glass Sky,
// and "follow system" (the System sentinel is resolved to Light/Dark in resolveActiveTheme,
// not listed here). The former decorative community skins were deprecated and removed; a
// persisted activeId that still points at one resolves to Dark via resolveActiveTheme.
export const BUILTIN_THEMES: Theme[] = [
  {
    id: LIGHT_THEME_ID,
    name: 'Light',
    appearance: 'light',
    cover: defaultThemeCover,
    builtin: true,
    created_at: T0,
    updated_at: T0,
  },
  { id: DARK_THEME_ID, name: 'Dark', appearance: 'dark', builtin: true, created_at: T0, updated_at: T0 },
  {
    id: NOTEBOOK_THEME_ID,
    name: 'Warm Notebook',
    appearance: 'light',
    builtin: true,
    created_at: T0,
    updated_at: T0,
    tokens: {
      light: {
        // Warm off-white paper surfaces (reduced blue light for eye comfort)
        '--bg-base': '#faf5eb',
        '--bg-1': '#f5efe3',
        '--bg-2': '#eee5d5',
        '--bg-3': '#e2d6c1',
        '--bg-6': '#8c7a64',
        '--bg-hover': '#eae0ce',
        '--bg-active': '#e0d3bd',

        // Warm espresso ink text
        '--text-primary': '#2b231a',
        '--text-secondary': '#5c4e3e',
        '--text-disabled': '#a59784',

        // Warm sepia borders
        '--border-base': '#e2d6c1',
        '--border-light': '#ede4d4',
        '--border-special': '#d4c3a7',

        // Warm low-blue-light semantic & brand accents
        '--primary': '#b35917',
        '--success': '#4d7c3f',
        '--warning': '#c47200',
        '--danger': '#c53f34',
        '--info': '#b35917',
        '--brand': '#b35917',
        '--brand-light': '#f4e4d2',
        '--brand-hover': '#964810',

        // Component surfaces
        '--message-user-bg': '#f2e4ce',
        '--message-tips-bg': '#f5ead8',
        '--workspace-btn-bg': '#ece1ce',
        '--thought-gradient': 'linear-gradient(90deg, #f3e6d2 0%, #f7efe1 100%)',

        // Special
        '--fill': '#f3ecdf',
        '--fill-0': '#faf5eb',
        '--dialog-fill-0': '#fcf8f0',
      },
    },
  },
  {
    id: SHIRAJ_GLASS_SKY_THEME_ID,
    name: 'Shiraj Agent: Glass Sky',
    appearance: 'light',
    cover: shirajGlassSkyCover,
    css: shirajGlassSkyCss,
    builtin: true,
    created_at: T0,
    updated_at: T0,
  },
];

export const BUILTIN_THEME_IDS = new Set(BUILTIN_THEMES.map((t) => t.id));
