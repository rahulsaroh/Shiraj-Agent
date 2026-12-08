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

export default i18n;
