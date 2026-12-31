/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Switch, Button, Tooltip, Message, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { Copy, Refresh, Link, Wifi, CloseWifi, Lock } from '@icon-park/react';

import { shell, tailscale, webui } from '@/common/adapter/ipcBridge';
import type { ITailscaleHttpsServeStatus, ITailscalePeer, ITailscaleStatus } from '@/common/adapter/ipcBridge';
import { configService } from '@/common/config/configService';
import { WEBUI_DEFAULT_PORT } from '@/common/config/constants';

export const DESKTOP_WEBUI_VPN_ONLY_KEY = 'webui.desktop.vpnOnly';
const DESKTOP_WEBUI_ALLOW_REMOTE_KEY = 'webui.desktop.allowRemote';

/** Validate that an external URL uses http: or https: before invoking shell.openExternal. */
export function isSafeExternalWebUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export type TailscaleSectionProps = {
  webuiPort?: number;
  webuiRunning?: boolean;
  httpsStatus?: ITailscaleHttpsServeStatus | null;
  onHttpsStatusChange?: (status: ITailscaleHttpsServeStatus | null) => void;
  onVpnOnlyChange?: (vpnOnly: boolean, bindAddress?: string) => Promise<void> | void;
};

const TailscaleSection: React.FC<TailscaleSectionProps> = ({
  webuiPort,
  webuiRunning,
  httpsStatus: externalHttpsStatus,
  onHttpsStatusChange,
  onVpnOnlyChange,
}) => {
  const { t } = useTranslation();
  const [status, setStatus] = useState<ITailscaleStatus | null>(null);
  const [internalHttpsStatus, setInternalHttpsStatus] = useState<ITailscaleHttpsServeStatus | null>(null);
  const [resolvedWebuiPort, setResolvedWebuiPort] = useState<number>(webuiPort ?? WEBUI_DEFAULT_PORT);
  const [resolvedWebuiRunning, setResolvedWebuiRunning] = useState<boolean>(webuiRunning ?? false);
  const [loading, setLoading] = useState(false);
  const [httpsLoading, setHttpsLoading] = useState(false);
  const [vpnOnlyLoading, setVpnOnlyLoading] = useState(false);
  const [peers, setPeers] = useState<ITailscalePeer[]>([]);
  const [installing, setInstalling] = useState(false);
  const [vpnOnly, setVpnOnly] = useState<boolean>(false);
  const refreshTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const httpsStatus = externalHttpsStatus !== undefined ? externalHttpsStatus : internalHttpsStatus;
  const activePort = webuiPort ?? resolvedWebuiPort;
  const isWebuiRunning = webuiRunning ?? resolvedWebuiRunning;

  const updateHttpsStatus = useCallback(
    (next: ITailscaleHttpsServeStatus | null) => {
      setInternalHttpsStatus(next);
      onHttpsStatusChange?.(next);
    },
    [onHttpsStatusChange]
  );

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const savedVpnOnly = configService.get(DESKTOP_WEBUI_VPN_ONLY_KEY) === true;
      setVpnOnly(savedVpnOnly);

      const [statusData, peersData, httpsData, webuiStatusData] = await Promise.all([
        tailscale.getStatus.invoke(),
        tailscale.getPeers.invoke(),
        tailscale.getHttpsServeStatus.invoke(),
        webuiPort === undefined || webuiRunning === undefined ? webui.getStatus.invoke() : Promise.resolve(null),
      ]);

      setStatus(statusData);
      setPeers(peersData || []);
      updateHttpsStatus(httpsData ?? null);

      if (webuiStatusData) {
        if (typeof webuiStatusData.port === 'number' && webuiStatusData.port > 0) {
          setResolvedWebuiPort(webuiStatusData.port);
        }
        setResolvedWebuiRunning(webuiStatusData.running === true);
      }
    } catch (error) {
      console.error('[TailscaleSection] Failed to load status:', error);
    } finally {
      setLoading(false);
    }
  }, [updateHttpsStatus, webuiPort, webuiRunning]);

  useEffect(() => {
    void loadStatus();
    refreshTimerRef.current = setInterval(() => {
      void loadStatus();
    }, 10000);
    return () => {
      if (refreshTimerRef.current) clearInterval(refreshTimerRef.current);
    };
  }, [loadStatus]);

  const handleInstall = async () => {
    setInstalling(true);
    try {
      const installerPath = await tailscale.downloadInstaller.invoke();
      if (!installerPath) {
        Message.error(t('settings.webui.tailscale.installFailed'));
        return;
      }
      const success = await tailscale.runInstaller.invoke();
      if (success) {
        Message.success(t('settings.webui.tailscale.installSuccess'));
        await loadStatus();
      } else {
        Message.error(t('settings.webui.tailscale.installFailed'));
      }
    } catch (error) {
      console.error('[TailscaleSection] Install error:', error);
      Message.error(t('settings.webui.tailscale.installFailed'));
    } finally {
      setInstalling(false);
    }
  };

  const handleDisconnect = async () => {
    try {
      await tailscale.stop.invoke();
      await loadStatus();
    } catch (error) {
      console.error('[TailscaleSection] Disconnect error:', error);
    }
  };

  const handleOpenAuth = async () => {
    try {
      await tailscale.openAuth.invoke();
    } catch (error) {
      console.error('[TailscaleSection] Open auth error:', error);
      Message.error(t('settings.webui.tailscale.openAuthFailed'));
    }
  };

  const handleCopy = (value: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(value);
    }
    Message.success(t('common.copySuccess', { defaultValue: 'Copied' }));
  };

  const handleOpenExternal = (url: string) => {
    if (!isSafeExternalWebUrl(url)) {
      console.warn('[TailscaleSection] Refusing to open unsafe external URL:', url);
      return;
    }
    const safeUrl = new URL(url.trim()).toString();
    void shell.openExternal.invoke(safeUrl).catch((error) => {
      console.error('[TailscaleSection] Failed to open external URL:', error);
    });
  };

  const handleToggleHttpsServe = async (enabled: boolean) => {
    setHttpsLoading(true);
    try {
      const result = enabled
        ? await tailscale.enableHttpsServe.invoke({ localPort: activePort })
        : await tailscale.disableHttpsServe.invoke();
      updateHttpsStatus(result ?? null);

      if (enabled && result?.serving) {
        Message.success(t('settings.webui.tailscale.httpsEnabled'));
      } else if (!enabled && result && !result.serving) {
        Message.success(t('settings.webui.tailscale.httpsDisabled'));
      } else if (result?.error) {
        Message.error(result.error);
      }
    } catch (error) {
      console.error('[TailscaleSection] HTTPS Serve toggle error:', error);
      Message.error(t('settings.webui.tailscale.httpsToggleFailed'));
    } finally {
      setHttpsLoading(false);
    }
  };

  const handleToggleVpnOnly = async (checked: boolean) => {
    const previous = vpnOnly;
    setVpnOnly(checked);
    setVpnOnlyLoading(true);

    // When HTTPS Serve is active, Tailscale proxies to loopback (127.0.0.1).
    // Otherwise bind strictly to the Tailscale interface IP when available.
    const bindAddress = checked ? (httpsStatus?.serving ? '127.0.0.1' : status?.tailscaleIP) : undefined;

    try {
      await configService.set(DESKTOP_WEBUI_VPN_ONLY_KEY, checked);

      if (onVpnOnlyChange) {
        await onVpnOnlyChange(checked, bindAddress);
      } else if (isWebuiRunning) {
        try {
          await Promise.race([webui.stop.invoke(), new Promise((resolve) => setTimeout(resolve, 1500))]);
        } catch (err) {
          console.error('[TailscaleSection] WebUI stop error:', err);
        }
        const persistedAllowRemote = configService.get(DESKTOP_WEBUI_ALLOW_REMOTE_KEY) === true;
        await webui.start.invoke({
          port: activePort,
          allowRemote: checked ? false : persistedAllowRemote,
          ...(bindAddress ? { bindAddress } : {}),
        });
        Message.success(t('settings.webui.restartSuccess'));
      }
    } catch (error) {
      setVpnOnly(previous);
      console.error('[TailscaleSection] Failed to update VPN-only binding:', error);
      Message.error(t('settings.webui.operationFailed'));
    } finally {
      setVpnOnlyLoading(false);
    }
  };

  const getStatusText = () => {
    if (!status?.installed) return t('settings.webui.tailscale.notInstalled');
    if (!status.running) return t('settings.webui.tailscale.disconnected');
    if (!status.authenticated) return t('settings.webui.tailscale.requireAuth');
    return t('settings.webui.tailscale.connected');
  };

  const getStatusColor = () => {
    if (!status?.installed) return 'text-t-tertiary';
    if (!status.running) return 'text-warning';
    if (!status.authenticated) return 'text-warning';
    return 'text-success';
  };

  const httpsBaseUrl = httpsStatus?.httpsBaseUrl || (status?.dnsName ? `https://${status.dnsName}` : null);
  const directTailscaleUrl = status?.tailscaleIP ? `http://${status.tailscaleIP}:${activePort}` : null;
  const primaryAccessUrl = httpsStatus?.serving && httpsBaseUrl ? httpsBaseUrl : directTailscaleUrl;

  return (
    <div className='px-[12px] md:px-[28px] py-14px bg-2 rd-16px'>
      <div className='mb-8px rd-10px border border-line bg-fill-1 px-10px py-8px flex items-start gap-6px'>
        <Wifi theme='outline' size='16' className='mt-1px text-[rgb(var(--primary-6))]' />
        <div className='text-12px text-t-secondary leading-relaxed'>{t('settings.webui.tailscale.description')}</div>
      </div>

      <div className='flex items-center justify-between gap-12px py-8px'>
        <span className='text-14px text-t-secondary shrink-0'>{t('settings.webui.tailscale.status')}:</span>
        <div className='flex items-center gap-8px'>
          <span className={`text-14px font-500 ${getStatusColor()}`}>{getStatusText()}</span>
          <Button
            type='text'
            size='small'
            aria-label={t('common.refresh', { defaultValue: 'Refresh' })}
            onClick={() => void loadStatus()}
            loading={loading}
          >
            <Refresh size={14} spin={loading} />
          </Button>
        </div>
      </div>

      {status?.installed && status.authenticated && status.tailscaleIP && (
        <>
          <div className='border-t border-line my-8px' />
          <div className='space-y-8px'>
            {/* Tailscale IP */}
            <div className='flex items-center justify-between gap-12px'>
              <span className='text-14px text-t-secondary shrink-0'>{t('settings.webui.tailscale.tailscaleIP')}:</span>
              <div className='inline-flex items-center gap-8px rd-100px border border-line bg-fill-1 px-10px py-4px min-w-0'>
                <span className='text-14px text-t-primary font-mono truncate'>{status.tailscaleIP}</span>
                <Tooltip content={t('common.copy')}>
                  <Button
                    type='text'
                    size='mini'
                    data-testid='tailscale-copy-ip'
                    className='rd-100px !px-6px inline-flex items-center !h-24px'
                    onClick={() => handleCopy(status.tailscaleIP!)}
                  >
                    <Copy size={14} />
                  </Button>
                </Tooltip>
              </div>
            </div>

            {status.machineName && (
              <div className='flex items-center justify-between gap-12px'>
                <span className='text-14px text-t-secondary shrink-0'>
                  {t('settings.webui.tailscale.machineName')}:
                </span>
                <span className='text-14px text-t-primary truncate'>{status.machineName}</span>
              </div>
            )}

            <div className='border-t border-line my-8px' />

            {/* Tailscale HTTPS Serve ("Access From Anywhere") */}
            <div className='flex items-center justify-between gap-12px'>
              <div className='flex items-center gap-6px min-w-0'>
                <Lock theme='outline' size='14' className='text-[rgb(var(--primary-6))] shrink-0' />
                <span className='text-14px text-t-primary font-500'>
                  {t('settings.webui.tailscale.httpsServeTitle')}
                </span>
                <Tag size='small' color={httpsStatus?.serving ? 'green' : 'gray'}>
                  {httpsStatus?.serving
                    ? t('settings.webui.tailscale.httpsServeActive')
                    : t('settings.webui.tailscale.httpsServeOff')}
                </Tag>
              </div>
              <Switch
                checked={httpsStatus?.serving === true}
                loading={httpsLoading}
                aria-label={t('settings.webui.tailscale.httpsServeTitle')}
                onChange={(checked) => void handleToggleHttpsServe(checked)}
              />
            </div>
            <div className='text-12px text-t-tertiary'>
              {httpsStatus?.actionHint || t('settings.webui.tailscale.httpsServeDesc')}
            </div>

            {/* Active Access URL */}
            {primaryAccessUrl && (
              <div className='flex items-center justify-between gap-12px'>
                <span className='text-14px text-t-secondary shrink-0'>
                  {httpsStatus?.serving
                    ? t('settings.webui.tailscale.httpsUrl')
                    : t('settings.webui.tailscale.webuiUrl')}
                  :
                </span>
                <div className='inline-flex items-center gap-8px rd-100px border border-line bg-fill-1 px-10px py-4px min-w-0 flex-1'>
                  <span className='text-14px text-t-primary font-mono truncate'>{primaryAccessUrl}</span>
                  <Tooltip content={t('common.copy')}>
                    <Button
                      type='text'
                      size='mini'
                      data-testid='tailscale-copy-url'
                      className='rd-100px !px-6px inline-flex items-center !h-24px'
                      onClick={() => handleCopy(primaryAccessUrl)}
                    >
                      <Copy size={14} />
                    </Button>
                  </Tooltip>
                  <Tooltip content={t('settings.webui.tailscale.openWebUI')}>
                    <Button
                      type='text'
                      size='mini'
                      data-testid='tailscale-open-url'
                      className='rd-100px !px-6px inline-flex items-center !h-24px'
                      onClick={() => handleOpenExternal(primaryAccessUrl)}
                    >
                      <Link size={14} />
                    </Button>
                  </Tooltip>
                </div>
              </div>
            )}

            {/* Mobile PWA URL when HTTPS Serve is active */}
            {httpsStatus?.serving && httpsStatus.mobilePwaUrl && (
              <div className='flex items-center justify-between gap-12px'>
                <span className='text-14px text-t-secondary shrink-0'>
                  {t('settings.webui.tailscale.mobilePwaUrl')}:
                </span>
                <div className='inline-flex items-center gap-8px rd-100px border border-line bg-fill-1 px-10px py-4px min-w-0 flex-1'>
                  <span className='text-13px text-t-primary font-mono truncate'>{httpsStatus.mobilePwaUrl}</span>
                  <Tooltip content={t('common.copy')}>
                    <Button
                      type='text'
                      size='mini'
                      data-testid='tailscale-copy-pwa-url'
                      className='rd-100px !px-6px inline-flex items-center !h-24px'
                      onClick={() => handleCopy(httpsStatus.mobilePwaUrl!)}
                    >
                      <Copy size={14} />
                    </Button>
                  </Tooltip>
                </div>
              </div>
            )}

            {/* VPN-Only Binding Toggle */}
            <div className='flex items-center justify-between gap-12px pt-4px'>
              <span className='text-14px text-t-secondary shrink-0'>
                {t('settings.webui.tailscale.enableVPNOnly')}:
              </span>
              <Switch
                checked={vpnOnly}
                loading={vpnOnlyLoading}
                aria-label={t('settings.webui.tailscale.enableVPNOnly')}
                onChange={(checked) => void handleToggleVpnOnly(checked)}
              />
            </div>
            <div className='text-12px text-t-tertiary'>{t('settings.webui.tailscale.vpnOnlyDesc')}</div>
          </div>
        </>
      )}

      {!status?.installed && (
        <>
          <div className='border-t border-line my-8px' />
          <div className='space-y-8px'>
            <div className='text-14px text-t-tertiary text-center'>{t('settings.webui.tailscale.notInstalled')}</div>
            <Button type='primary' size='large' long loading={installing} onClick={() => void handleInstall()}>
              {installing ? t('settings.webui.tailscale.installing') : t('settings.webui.tailscale.install')}
            </Button>
          </div>
        </>
      )}

      {status?.installed && !status.authenticated && (
        <>
          <div className='border-t border-line my-8px' />
          <div className='space-y-8px'>
            <div className='text-14px text-warning text-center'>{t('settings.webui.tailscale.requireAuth')}</div>
            <div className='text-12px text-t-tertiary text-center'>{t('settings.webui.tailscale.requireAuthDesc')}</div>
            <Button type='primary' size='large' long onClick={() => void handleOpenAuth()}>
              {t('settings.webui.tailscale.authUrl')}
            </Button>
          </div>
        </>
      )}

      {status?.installed && status.authenticated && (
        <>
          <div className='border-t border-line my-8px' />
          <div className='space-y-8px'>
            <div className='flex items-center justify-between gap-12px'>
              <span className='text-14px text-t-secondary shrink-0'>{t('settings.webui.tailscale.peers')}</span>
              <Button type='text' size='small' onClick={() => void loadStatus()} loading={loading}>
                <Refresh size={14} spin={loading} />
              </Button>
            </div>
            {peers.length === 0 ? (
              <div className='text-12px text-t-tertiary text-center py-8px'>
                {t('settings.webui.tailscale.noPeers')}
              </div>
            ) : (
              <div className='space-y-4px max-h-60px overflow-y-auto'>
                {peers.map((peer) => (
                  <div key={peer.ip} className='flex items-center justify-between gap-8px p-8px bg-fill-1 rd-8px'>
                    <div className='flex items-center gap-8px'>
                      <Wifi theme='outline' size='16' className='text-[rgb(var(--primary-6))]' />
                      <span className='text-14px text-t-primary'>{peer.name || peer.ip}</span>
                      <span className='text-12px text-t-tertiary'>({peer.ip})</span>
                    </div>
                    <span className={`text-12px ${peer.online ? 'text-success' : 'text-t-tertiary'}`}>
                      {peer.online ? '🟢' : '⚪'}
                    </span>
                  </div>
                ))}
              </div>
            )}
            <div className='pt-8px'>
              <Button type='secondary' size='small' long onClick={() => void handleDisconnect()}>
                <CloseWifi size={14} className='mr-6px' />
                {t('settings.webui.tailscale.disconnect')}
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default TailscaleSection;
