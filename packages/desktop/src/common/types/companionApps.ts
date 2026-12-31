export const COMPANION_APPS = {
  handy: 'Handy',
  voicestudio: 'VoiceStudio',
  mailcraft: 'MailCraft',
  hyperframes: 'HyperFrames',
  keyvault: 'KeyVault',
} as const;

export type CompanionAppId = keyof typeof COMPANION_APPS;
export type CompanionAppStatus = {
  id: CompanionAppId;
  installed: boolean;
  installerAvailable: boolean;
};

export const COMPANION_CHANNELS = {
  list: 'companion-apps:list',
  install: 'companion-apps:install',
  run: 'companion-apps:run',
} as const;
