/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Switch, Button, Tooltip, Message } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { Copy, Refresh, Link, Unlock, Lock, Download, Wifi, CloseWifi, Setting } from '@icon-park/react';

import { tailscale } from '@/common/adapter/ipcBridge';
import type { ITailscaleStatus, ITailscalePeer } from '@/common/adapter/ipcBridge';

const TailscaleSection: React.FC = () => {
  const { t } = useTranslation();
  const [status, setStatus] = useState<ITailscaleStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [peers, setPeers] = useState<ITailscalePeer[]>([]);
  const [installing, setInstalling] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [vpnOnly, setVpnOnly] = useState(false);
  const refreshTimerRef = useRef<NodeJS.Timeout | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const [statusData, peersData] = await Promise.all([tailscale.getStatus.invoke(), tailscale.getPeers.invoke()]);
      setStatus(statusData);
      setPeers(peersData || []);
    } catch (error) {
      console.error('[TailscaleSection] Failed to load status:', error);
    }
  }, []);

  useEffect(() => {
    loadStatus();
    refreshTimerRef.current = setInterval(loadStatus, 10000);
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
      const success = await tailscale.runInstaller.invoke({ path: installerPath });
      if (success) {
        Message.success(t('settings.webui.tailscale.installFailed').replace('Failed', 'Success'));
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

  const handleConnect = async () => {
    setConnecting(true);
    try {
      await tailscale.start.invoke();
      await loadStatus();
    } catch (error) {
      console.error('[TailscaleSection] Connect error:', error);
      Message.error(t('settings.webui.tailscale.connectFailed'));
    } finally {
      setConnecting(false);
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

  const handleOpenWebUI = () => {
    if (status?.tailscaleIP) {
      const url = `http://${status.tailscaleIP}:25808`;
      window.open(url, '_blank');
    }
  };

  const handleCopyUrl = () => {
    if (status?.tailscaleIP) {
      const url = `http://${status.tailscaleIP}:25808`;
      navigator.clipboard.writeText(url);
      Message.success(t('common.copySuccess', { defaultValue: 'Copied' }));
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

  return (
    <div className='px-[12px] md:px-[28px] py-14px bg-2 rd-16px'>
      <div className='mb-8px rd-10px border border-line bg-fill-1 px-10px py-8px flex items-start gap-6px'>
        <Wifi theme='outline' size='16' className='mt-1px text-[rgb(var(--primary-6))]' />
        <div className='text-12px text-t-secondary leading-relaxed'>{t('settings.webui.tailscale.description')}</div>
      </div>

      <div className='flex items-center justify-between gap-12px py-8px'>
        <span className='text-14px text-t-secondary shrink-0'>{t('settings.webui.tailscale.status')}:</span>
        <span className={`text-14px font-500 ${getStatusColor()}`}>{getStatusText()}</span>
        <Button type='text' size='small' onClick={loadStatus} loading={loading}>
          <Refresh size={14} spin={loading} />
        </Button>
      </div>

      {status?.installed && status.authenticated && status.tailscaleIP && (
        <div className='border-t border-line my-8px' />
      )}

      {status?.installed && status.authenticated && status.tailscaleIP && (
        <div className='space-y-8px'>
          <div className='flex items-center justify-between gap-12px'>
            <span className='text-14px text-t-secondary shrink-0'>{t('settings.webui.tailscale.tailscaleIP')}:</span>
            <div className='inline-flex items-center gap-8px rd-100px border border-line bg-fill-1 px-10px py-4px min-w-0'>
              <span className='text-14px text-t-primary font-mono truncate'>{status.tailscaleIP}</span>
              <Tooltip content={t('common.copy')}>
                <Button
                  type='text'
                  size='mini'
                  className='rd-100px !px-6px inline-flex items-center !h-24px'
                  onClick={handleCopyUrl}
                >
                  <Copy size={14} />
                </Button>
              </Tooltip>
            </div>
          </div>

          {status.machineName && (
            <div className='flex items-center justify-between gap-12px'>
              <span className='text-14px text-t-secondary shrink-0'>{t('settings.webui.tailscale.machineName')}:</span>
              <span className='text-14px text-t-primary truncate'>{status.machineName}</span>
            </div>
          )}

          <div className='border-t border-line my-8px' />

          <div className='flex items-center justify-between gap-12px'>
            <span className='text-14px text-t-secondary shrink-0'>{t('settings.webui.tailscale.webuiUrl')}:</span>
            <div className='inline-flex items-center gap-8px rd-100px border border-line bg-fill-1 px-10px py-4px min-w-0 flex-1'>
              <span className='text-14px text-t-primary font-mono truncate'>http://{status.tailscaleIP}:25808</span>
              <Tooltip content={t('common.copy')}>
                <Button
                  type='text'
                  size='mini'
                  className='rd-100px !px-6px inline-flex items-center !h-24px'
                  onClick={handleCopyUrl}
                >
                  <Copy size={14} />
                </Button>
              </Tooltip>
              <Tooltip content={t('settings.webui.tailscale.openWebUI')}>
                <Button
                  type='text'
                  size='mini'
                  className='rd-100px !px-6px inline-flex items-center !h-24px'
                  onClick={handleOpenWebUI}
                >
                  <Link size={14} />
                </Button>
              </Tooltip>
            </div>
          </div>

          <div className='flex items-center justify-between gap-12px'>
            <span className='text-14px text-t-secondary shrink-0'>{t('settings.webui.tailscale.enableVPNOnly')}:</span>
            <Switch checked={vpnOnly} onChange={setVpnOnly} />
          </div>
          <div className='text-12px text-t-tertiary ml-auto w-full'>{t('settings.webui.tailscale.vpnOnlyDesc')}</div>
        </div>
      )}

      {!status?.installed && <div className='border-t border-line my-8px' />}

      {!status?.installed && (
        <div className='space-y-8px'>
          <div className='text-14px text-t-tertiary text-center'>{t('settings.webui.tailscale.notInstalled')}</div>
          <Button type='primary' size='large' long loading={installing} onClick={handleInstall}>
            {installing ? t('settings.webui.tailscale.installing') : t('settings.webui.tailscale.install')}
          </Button>
        </div>
      )}

      {status?.installed && !status.authenticated && <div className='border-t border-line my-8px' />}

      {status?.installed && !status.authenticated && (
        <div className='space-y-8px'>
          <div className='text-14px text-warning text-center'>{t('settings.webui.tailscale.requireAuth')}</div>
          <div className='text-12px text-t-tertiary text-center'>{t('settings.webui.tailscale.requireAuthDesc')}</div>
          <Button type='primary' size='large' long loading={connecting} onClick={handleOpenAuth}>
            {connecting ? t('settings.webui.tailscale.connecting') : t('settings.webui.tailscale.authUrl')}
          </Button>
        </div>
      )}

      {status?.installed && status.running && !status.authenticated && <div className='border-t border-line my-8px' />}

      {status?.installed && status.running && !status.authenticated && (
        <div className='space-y-8px'>
          <div className='text-14px text-warning text-center'>{t('settings.webui.tailscale.requireAuth')}</div>
          <div className='text-12px text-t-tertiary text-center'>{t('settings.webui.tailscale.requireAuthDesc')}</div>
          <Button type='primary' size='large' long loading={connecting} onClick={handleOpenAuth}>
            {connecting ? t('settings.webui.tailscale.connecting') : t('settings.webui.tailscale.authUrl')}
          </Button>
        </div>
      )}

      {status?.installed && status.authenticated && <div className='border-t border-line my-8px' />}

      {status?.installed && status.authenticated && (
        <div className='space-y-8px'>
          <div className='flex items-center justify-between gap-12px'>
            <span className='text-14px text-t-secondary shrink-0'>{t('settings.webui.tailscale.peers')}</span>
            <Button type='text' size='small' onClick={loadStatus} loading={loading}>
              <Refresh size={14} spin={loading} />
            </Button>
          </div>
          {peers.length === 0 ? (
            <div className='text-12px text-t-tertiary text-center py-8px'>{t('settings.webui.tailscale.noPeers')}</div>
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
            <Button type='secondary' size='small' long onClick={handleDisconnect}>
              <CloseWifi size={14} className='mr-6px' />
              {t('settings.webui.tailscale.disconnect')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};

export default TailscaleSection;
