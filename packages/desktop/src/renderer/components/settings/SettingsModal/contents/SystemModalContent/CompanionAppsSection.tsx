import React, { useCallback, useEffect, useState } from 'react';
import { Button, Message } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { COMPANION_APPS, type CompanionAppId, type CompanionAppStatus } from '@/common/types/companionApps';
import PreferenceRow from './PreferenceRow';

type Action = 'install' | 'run';
type Pending = Partial<Record<CompanionAppId, Action>>;

export default function CompanionAppsSection() {
  const { t } = useTranslation();
  const [apps, setApps] = useState<CompanionAppStatus[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [pending, setPending] = useState<Pending>({});

  const refresh = useCallback(async () => {
    try {
      const statuses = await window.electronAPI?.listCompanionApps?.();
      setApps(statuses ?? []);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);

  async function handleAction(id: CompanionAppId, action: Action) {
    const api = window.electronAPI;
    const invoke = action === 'install' ? api?.installCompanionApp : api?.runCompanionApp;
    if (!invoke) return;
    setPending((previous) => ({ ...previous, [id]: action }));
    const name = COMPANION_APPS[id];
    try {
      await invoke(id);
      Message.success(
        t(action === 'install' ? 'settings.companionApps.installedMessage' : 'settings.companionApps.openedMessage', {
          name,
        })
      );
    } catch {
      Message.error(
        t(action === 'install' ? 'settings.companionApps.installError' : 'settings.companionApps.runError', { name })
      );
    } finally {
      await refresh();
      setPending((previous) => ({ ...previous, [id]: undefined }));
    }
  }

  if (!apps.length && !loadError) return null;

  return (
    <section className='px-[12px] md:px-[24px] py-16px bg-2 rd-16px' aria-labelledby='companion-apps-title'>
      <h2 id='companion-apps-title' className='m-0 text-16px font-600 text-1'>
        {t('settings.companionApps.title')}
      </h2>
      {loadError && (
        <div className='flex items-center justify-between gap-8px pt-8px'>
          <span role='alert'>{t('settings.companionApps.loadError')}</span>
          <Button size='small' onClick={() => void refresh()}>
            {t('settings.companionApps.retry')}
          </Button>
        </div>
      )}
      <div className='divide-y divide-border-2'>
        {apps.map(({ id, installed, installerAvailable }) => {
          const name = COMPANION_APPS[id];
          const status = installed ? 'installed' : installerAvailable ? 'notInstalled' : 'installerMissing';
          return (
            <PreferenceRow key={id} label={name} description={t(`settings.companionApps.${status}`)}>
              <div className='flex gap-8px'>
                <Button
                  size='small'
                  disabled={installed || !installerAvailable || !!pending[id]}
                  loading={pending[id] === 'install'}
                  aria-label={t('settings.companionApps.installLabel', { name })}
                  onClick={() => void handleAction(id, 'install')}
                >
                  {t('settings.companionApps.install')}
                </Button>
                <Button
                  size='small'
                  type='primary'
                  disabled={!installed || !!pending[id]}
                  loading={pending[id] === 'run'}
                  aria-label={t('settings.companionApps.runLabel', { name })}
                  onClick={() => void handleAction(id, 'run')}
                >
                  {t('settings.companionApps.run')}
                </Button>
              </div>
            </PreferenceRow>
          );
        })}
      </div>
    </section>
  );
}
