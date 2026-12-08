/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import i18n from 'i18next';
import { DEFAULT_LANGUAGE } from '@/common/config/i18n';
import enUS from '@renderer/services/i18n/locales/en-US/index';

/** Resolves after English translations have loaded. */
export const i18nReady = i18n
  .init({
    resources: { [DEFAULT_LANGUAGE]: { translation: enUS } },
    lng: DEFAULT_LANGUAGE,
    supportedLngs: [DEFAULT_LANGUAGE],
    fallbackLng: DEFAULT_LANGUAGE,
    debug: false,
    interpolation: { escapeValue: false },
  })
  .catch((error: Error) => {
    console.error('[Main Process] Failed to initialize i18n:', error);
  });

export default i18n;
