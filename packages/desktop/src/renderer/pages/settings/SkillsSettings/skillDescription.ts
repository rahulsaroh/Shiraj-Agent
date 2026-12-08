import type { TFunction } from 'i18next';
import type { I18nKey } from '@/renderer/services/i18n';

const builtinDescriptionKeys = new Map<string, I18nKey>([
  ['x-recruiter', 'settings.skillsHub.builtinDescriptions.xRecruiter'],
  ['xiaohongshu-recruiter', 'settings.skillsHub.builtinDescriptions.xiaohongshuRecruiter'],
  ['weixin-file-send', 'settings.skillsHub.builtinDescriptions.weixinFileSend'],
]);

/** Use English display metadata for known bundled skills. */
export function getSkillDescription(
  skill: { name: string; description: string; source?: string },
  t: TFunction
): string {
  const key = builtinDescriptionKeys.get(skill.name);
  return skill.source === 'builtin' && key ? t(key) : skill.description;
}
