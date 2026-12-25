/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Empty, Modal, Tabs, Tag } from '@arco-design/web-react';
import { Copy, Delete, Iphone, Refresh, Shield } from '@icon-park/react';
import QRCode from 'qrcode';
import { useTranslation } from 'react-i18next';
import { ecosystem as ecosystemIpc } from '@/common/adapter/ipcBridge';
import type { EcoCompanionDevice } from '@/common/ecosystem/types';

export type DeviceQrPairingModalProps = {
  visible: boolean;
  onClose: () => void;
  devices: EcoCompanionDevice[];
  onDevicesChanged?: () => void;
};

type PairingPayload = {
  code: string;
  expiresAt: number;
  grantId: string;
  httpsBaseUrl: string | null;
  qrUri: string;
  scopes: string[];
};

type ParsedQrSvg = {
  viewBox: string;
  bgPath: string;
  strokePath: string;
};

/** Parse the two deterministic `<path>` elements produced by `QRCode.toString(..., { type: 'svg' })`. */
function parseQrSvgPaths(svgMarkup: string): ParsedQrSvg | null {
  const viewBoxMatch = /viewBox="([^"]+)"/i.exec(svgMarkup);
  const bgMatch = /<path[^>]*fill="[^"]+"[^>]*d="([^"]+)"/i.exec(svgMarkup);
  const strokeMatch = /<path[^>]*stroke="[^"]+"[^>]*d="([^"]+)"/i.exec(svgMarkup);
  if (!viewBoxMatch || !strokeMatch) return null;
  return {
    viewBox: viewBoxMatch[1],
    bgPath: bgMatch?.[1] ?? '',
    strokePath: strokeMatch[1],
  };
}

/** Synchronous ISO/IEC 18004 SVG path builder (margin=4 quiet zone) for instant first-frame render. */
function buildSyncQrSvg(uri: string): ParsedQrSvg {
  const qr = QRCode.create(uri, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const margin = 4;
  const total = size + margin * 2;
  const segments: string[] = [];
  for (let r = 0; r < size; r++) {
    let runStart = -1;
    for (let c = 0; c <= size; c++) {
      const dark = c < size && Boolean(qr.modules.get(r, c));
      if (dark && runStart < 0) {
        runStart = c;
      } else if (!dark && runStart >= 0) {
        segments.push(`M${runStart + margin} ${r + margin + 0.5}h${c - runStart}`);
        runStart = -1;
      }
    }
  }
  return {
    viewBox: `0 0 ${total} ${total}`,
    bgPath: `M0 0h${total}v${total}H0z`,
    strokePath: segments.join(''),
  };
}

export const DeviceQrPairingModal: React.FC<DeviceQrPairingModalProps> = ({
  visible,
  onClose,
  devices,
  onDevicesChanged,
}) => {
  const { t } = useTranslation();
  const [pairing, setPairing] = useState<PairingPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [qrSvg, setQrSvg] = useState<ParsedQrSvg>(() => buildSyncQrSvg('aionui-companion://v1'));

  const generateCode = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await ecosystemIpc.createQrPairingCode();
      if (res.success) {
        const d = res.data;
        setPairing({
          code: String(d.code ?? ''),
          expiresAt: Number(d.expiresAt ?? Date.now() + 300_000),
          grantId: String(d.grantId ?? ''),
          httpsBaseUrl: typeof d.httpsBaseUrl === 'string' ? d.httpsBaseUrl : null,
          qrUri: String(d.qrUri ?? ''),
          scopes: Array.isArray(d.scopes) ? (d.scopes as string[]) : [],
        });
      } else {
        setErrorMsg('error' in res ? res.error : 'Failed to create QR pairing code.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (visible && !pairing) {
      void generateCode();
    }
  }, [visible, pairing, generateCode]);

  useEffect(() => {
    const uri = pairing?.qrUri?.trim() || 'aionui-companion://v1';
    let cancelled = false;
    setQrSvg(buildSyncQrSvg(uri));
    void QRCode.toString(uri, {
      type: 'svg',
      margin: 4,
      errorCorrectionLevel: 'M',
    })
      .then((svgMarkup) => {
        if (cancelled) return;
        const parsed = parseQrSvgPaths(svgMarkup);
        if (parsed) setQrSvg(parsed);
      })
      .catch((): void => undefined);
    return () => {
      cancelled = true;
    };
  }, [pairing?.qrUri]);

  const handleCopy = async (label: string, text: string): Promise<void> => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      }
      setCopiedLabel(label);
      setTimeout(() => setCopiedLabel((curr) => (curr === label ? null : curr)), 2000);
    } catch {
      setCopiedLabel(label);
    }
  };

  const handleRevoke = async (deviceId: string): Promise<void> => {
    setRevokingId(deviceId);
    try {
      await ecosystemIpc.revokeCompanionDevice(deviceId);
      onDevicesChanged?.();
    } finally {
      setRevokingId(null);
    }
  };

  const baseUrlDisplay = pairing?.httpsBaseUrl ?? 'http://127.0.0.1:25808';
  const flutterSnippet = `final companion = AionCompanionClient(
  baseUrl: '${baseUrlDisplay}',
  deviceId: 'android-phone-1',
  appId: 'step_count',
);
final token = await companion.pairFromQrUri('${pairing?.qrUri ?? 'aionui-companion://v1?...'}');`;

  const tsSnippet = `const res = await fetch('${baseUrlDisplay}/api/org-remote/pair', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ code: '${pairing?.code ?? 'XXXX-XXXX'}', appId: 'mobile_pwa', role: 'companion' }),
});`;

  return (
    <Modal
      visible={visible}
      onCancel={onClose}
      footer={null}
      style={{ width: 640, maxWidth: '95vw' }}
      title={
        <div className='flex items-center gap-2'>
          <Iphone size={16} className='text-primary' />
          <span>
            {t('ecosystem.connectors.pairing.title', {
              defaultValue: 'Pair Mobile App or Wear OS Watch (QR)',
            })}
          </span>
        </div>
      }
    >
      <div className='flex flex-col gap-4'>
        <Alert
          type='info'
          icon={<Shield size={14} />}
          content={t('ecosystem.connectors.pairing.securityNotice', {
            defaultValue:
              'Least-privilege companion token: allows health, habits, tasks & briefing sync only. Hard-blocked (403) on filesystem, shell, and external publishing.',
          })}
        />

        {errorMsg && <Alert type='warning' content={errorMsg} />}

        <div className='grid grid-cols-1 sm:grid-cols-[176px_1fr] gap-4 p-3 rounded-xl bg-2 border border-b-light'>
          <div className='flex flex-col items-center justify-center gap-2'>
            <div className='rounded-lg bg-white p-2 border border-b-light inline-flex items-center justify-center'>
              <svg
                width={152}
                height={152}
                viewBox={qrSvg.viewBox}
                shapeRendering='crispEdges'
                role='img'
                data-qr-standard='ISO-IEC-18004'
                aria-label={t('ecosystem.connectors.pairing.qrAria', {
                  defaultValue: 'Companion device pairing QR code',
                })}
              >
                {qrSvg.bgPath && <path fill='white' d={qrSvg.bgPath} />}
                <path stroke='black' strokeWidth={1} d={qrSvg.strokePath} />
              </svg>
            </div>
            <Button
              size='mini'
              type='secondary'
              icon={<Refresh size={12} />}
              loading={loading}
              onClick={() => void generateCode()}
            >
              {t('ecosystem.connectors.pairing.regenerate', { defaultValue: 'New Code' })}
            </Button>
          </div>

          <div className='flex flex-col justify-between gap-2 min-w-0'>
            <div>
              <div className='text-[11px] text-t-tertiary'>
                {t('ecosystem.connectors.pairing.shortCode', { defaultValue: '5-Minute Single-Use Pairing Code' })}
              </div>
              <div className='flex items-center gap-2 mt-0.5'>
                <span className='text-lg font-mono font-bold text-t-primary tracking-wider'>
                  {pairing?.code || '----'}
                </span>
                <Button
                  size='mini'
                  type='outline'
                  icon={<Copy size={12} />}
                  onClick={() => void handleCopy('code', pairing?.code ?? '')}
                >
                  {copiedLabel === 'code'
                    ? t('ecosystem.common.copied', { defaultValue: 'Copied' })
                    : t('ecosystem.common.copy', { defaultValue: 'Copy' })}
                </Button>
              </div>
            </div>

            <div className='flex flex-wrap items-center gap-1.5 text-xs'>
              <Tag size='small' color={pairing?.httpsBaseUrl ? 'green' : 'orangered'}>
                {pairing?.httpsBaseUrl
                  ? t('ecosystem.connectors.pairing.tailscaleHttps', { defaultValue: 'Tailscale HTTPS Active' })
                  : t('ecosystem.connectors.pairing.lanFallback', { defaultValue: 'Local LAN Fallback' })}
              </Tag>
              <span className='text-t-secondary truncate'>{baseUrlDisplay}</span>
            </div>

            <div className='flex items-center gap-2'>
              <code className='text-[11px] bg-1 px-2 py-1 rounded border border-b-light text-t-secondary truncate flex-1'>
                {pairing?.qrUri || 'aionui-companion://v1?...'}
              </code>
              <Button
                size='mini'
                type='secondary'
                icon={<Copy size={12} />}
                onClick={() => void handleCopy('uri', pairing?.qrUri ?? '')}
              >
                {copiedLabel === 'uri'
                  ? t('ecosystem.common.copied', { defaultValue: 'Copied' })
                  : t('ecosystem.connectors.pairing.copyUri', { defaultValue: 'Copy URI' })}
              </Button>
            </div>
          </div>
        </div>

        <Tabs size='small' defaultActiveTab='flutter'>
          <Tabs.TabPane key='flutter' title='Flutter / Dart SDK'>
            <div className='relative'>
              <pre className='text-[11px] p-3 rounded-lg bg-2 border border-b-light text-t-primary overflow-x-auto m-0'>
                {flutterSnippet}
              </pre>
              <div className='mt-2 flex justify-end'>
                <Button
                  size='mini'
                  type='secondary'
                  icon={<Copy size={12} />}
                  onClick={() => void handleCopy('flutter', flutterSnippet)}
                >
                  {copiedLabel === 'flutter'
                    ? t('ecosystem.common.copied', { defaultValue: 'Copied' })
                    : t('ecosystem.connectors.pairing.copySnippet', { defaultValue: 'Copy Dart Snippet' })}
                </Button>
              </div>
            </div>
          </Tabs.TabPane>
          <Tabs.TabPane key='ts' title='TypeScript / PWA'>
            <div className='relative'>
              <pre className='text-[11px] p-3 rounded-lg bg-2 border border-b-light text-t-primary overflow-x-auto m-0'>
                {tsSnippet}
              </pre>
              <div className='mt-2 flex justify-end'>
                <Button
                  size='mini'
                  type='secondary'
                  icon={<Copy size={12} />}
                  onClick={() => void handleCopy('ts', tsSnippet)}
                >
                  {copiedLabel === 'ts'
                    ? t('ecosystem.common.copied', { defaultValue: 'Copied' })
                    : t('ecosystem.connectors.pairing.copyTs', { defaultValue: 'Copy TS Snippet' })}
                </Button>
              </div>
            </div>
          </Tabs.TabPane>
        </Tabs>

        <div className='flex flex-col gap-2'>
          <div className='text-xs font-semibold text-t-primary'>
            {t('ecosystem.connectors.pairing.pairedDevices', { defaultValue: 'Paired Companion Devices' })} (
            {devices.length})
          </div>
          {devices.length === 0 ? (
            <Empty
              description={t('ecosystem.connectors.pairing.noDevices', {
                defaultValue: 'No mobile apps or watches paired yet.',
              })}
            />
          ) : (
            <div className='flex flex-col gap-2 max-h-44 overflow-y-auto'>
              {devices.map((dev) => (
                <div
                  key={dev.id}
                  className='flex items-center justify-between gap-2 p-2.5 rounded-lg bg-2 border border-b-light'
                >
                  <div className='flex flex-col min-w-0'>
                    <div className='flex items-center gap-1.5'>
                      <span className='text-xs font-medium text-t-primary truncate'>{dev.name}</span>
                      <Tag size='small'>{dev.platform}</Tag>
                      <Tag size='small' color='arcoblue'>
                        {dev.transport}
                      </Tag>
                    </div>
                    <span className='text-[11px] text-t-tertiary truncate'>
                      {dev.appId} · {dev.deviceId}
                    </span>
                  </div>
                  <Button
                    size='mini'
                    status='danger'
                    type='outline'
                    icon={<Delete size={12} />}
                    loading={revokingId === dev.deviceId}
                    onClick={() => void handleRevoke(dev.deviceId)}
                  >
                    {t('ecosystem.connectors.pairing.revoke', { defaultValue: 'Revoke' })}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};
