import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import { DEFAULT_LANGUAGE } from '@/common/config/i18n';
import { applyDocumentDirection } from './direction';
import enUS from './locales/en-US/index';

export type { I18nKey, I18nModule } from './i18n-keys';
export { normalizeLanguageCode } from '@/common/config/i18n';
export type { SupportedLanguage } from '@/common/config/i18n';

export const supportedLanguages = [DEFAULT_LANGUAGE] as const;

i18n
  .use(initReactI18next)
  .init({
    resources: { [DEFAULT_LANGUAGE]: { translation: enUS } },
    lng: DEFAULT_LANGUAGE,
    supportedLngs: [...supportedLanguages],
    fallbackLng: DEFAULT_LANGUAGE,
    debug: false,
    interpolation: { escapeValue: false },
  })
  .catch((error: Error) => {
    console.error('Failed to initialize i18n:', error);
  });

applyDocumentDirection(DEFAULT_LANGUAGE);
i18n.on('languageChanged', (lng: string) => applyDocumentDirection(lng));

// Test seam (V7 locale/RTL e2e): expose the live instance so Playwright can
// inject additional locale bundles and switch language in the running app.
// Gated on the preload-provided E2E flag — never set in production.
const W =
  typeof window !== 'undefined'
    ? (window as unknown as { __aionuiE2ETest?: boolean; __i18n?: typeof i18n })
    : undefined;
if (W?.__aionuiE2ETest) {
  W.__i18n = i18n;
}

export default i18n;
