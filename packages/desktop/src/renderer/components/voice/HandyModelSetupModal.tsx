/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { HandyModelCatalogEntry, HandyModelDownloadProgress } from '@/common/voice/types';
import { Button, Modal, Progress, Space, Tag, Typography } from '@arco-design/web-react';
import { CheckOne, CloseOne, Download, Voice } from '@icon-park/react';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

type HandyModelSetupModalProps = {
  visible: boolean;
  onClose: () => void;
  onModelReady?: (model: HandyModelCatalogEntry) => void;
};

/**
 * First-run modal prompting the user to select and download a streaming voice model
 * (defaulting to Handy's recommended Nemotron 3.5 ASR Streaming 0.6B — English + Hindi).
 */
export const HandyModelSetupModal: React.FC<HandyModelSetupModalProps> = ({ visible, onClose, onModelReady }) => {
  const { t } = useTranslation();
  const [models, setModels] = useState<HandyModelCatalogEntry[]>([]);
  const [progressMap, setProgressMap] = useState<Record<string, HandyModelDownloadProgress>>({});
  const [loading, setLoading] = useState(false);

  const loadModels = useCallback(async () => {
    if (!window.electronAPI?.voiceGetSuggestedModels) {
      return;
    }
    setLoading(true);
    try {
      const res = await window.electronAPI.voiceGetSuggestedModels();
      if (res?.success && Array.isArray(res.data)) {
        setModels(res.data);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!visible) {
      return;
    }
    void loadModels();
  }, [visible, loadModels]);

  useEffect(() => {
    const unsubscribe = window.electronAPI?.onVoiceModelDownloadProgress?.((progress) => {
      setProgressMap((current) => ({ ...current, [progress.modelId]: progress }));
      if (progress.status === 'completed') {
        void loadModels();
      }
    });
    return () => {
      unsubscribe?.();
    };
  }, [loadModels]);

  const handleDownload = useCallback(
    async (model: HandyModelCatalogEntry) => {
      if (!window.electronAPI?.voiceDownloadModel) {
        return;
      }
      setProgressMap((current) => ({
        ...current,
        [model.id]: {
          modelId: model.id,
          status: 'downloading',
          downloadedBytes: 0,
          totalBytes: 0,
          percent: 0,
        },
      }));
      const res = await window.electronAPI.voiceDownloadModel(model.id);
      if (res?.success && res.data?.status === 'completed') {
        onModelReady?.({ ...model, installed: true, localPath: res.data.localPath });
      }
    },
    [onModelReady]
  );

  const handleCancel = useCallback(async (modelId: string) => {
    await window.electronAPI?.voiceCancelModelDownload?.(modelId);
  }, []);

  return (
    <Modal
      visible={visible}
      title={
        <Space size={8}>
          <Voice theme='outline' size='18' />
          <span>{t('voice.modelSetup.title', { defaultValue: 'Download Voice Control Model' })}</span>
        </Space>
      }
      footer={<Button onClick={onClose}>{t('common.close', { defaultValue: 'Close' })}</Button>}
      onCancel={onClose}
      style={{ width: 580, maxWidth: '92vw' }}
    >
      <Typography.Paragraph className='text-t-secondary mb-16px'>
        {t('voice.modelSetup.subtitle', {
          defaultValue:
            'Choose a local streaming speech model to enable real-time voice control. Nemotron 3.5 ASR Streaming 0.6B is recommended for fast English and Hindi transcription.',
        })}
      </Typography.Paragraph>

      <div className='flex flex-col gap-12px'>
        {loading && models.length === 0 && (
          <Typography.Text className='text-t-tertiary'>
            {t('common.loading', { defaultValue: 'Loading models...' })}
          </Typography.Text>
        )}

        {models.map((model) => {
          const progress = progressMap[model.id];
          const isDownloading = progress?.status === 'downloading';
          const isInstalled = model.installed || progress?.status === 'completed';
          const canDirectDownload = Boolean(model.fileName);

          return (
            <div
              key={model.id}
              className='rounded-10px border border-solid border-border-base bg-fill-1 p-14px flex flex-col gap-8px'
            >
              <div className='flex items-start justify-between gap-12px'>
                <div className='flex flex-col gap-4px min-w-0'>
                  <Space size={6} wrap>
                    <Typography.Text bold className='text-t-primary'>
                      {model.name}
                    </Typography.Text>
                    {model.recommended && (
                      <Tag color='arcoblue' size='small'>
                        {t('voice.modelSetup.recommended', { defaultValue: 'Recommended' })}
                      </Tag>
                    )}
                    <Tag size='small'>{model.sizeLabel}</Tag>
                  </Space>
                  <Typography.Text className='text-12px text-t-secondary'>{model.description}</Typography.Text>
                  <Typography.Text className='text-12px text-t-tertiary'>{model.languages}</Typography.Text>
                </div>

                <div className='shrink-0'>
                  {isInstalled ? (
                    <Tag color='green' icon={<CheckOne theme='filled' size='14' />}>
                      {t('voice.modelSetup.ready', { defaultValue: 'Installed' })}
                    </Tag>
                  ) : isDownloading ? (
                    <Button
                      size='small'
                      status='danger'
                      icon={<CloseOne theme='outline' size='14' />}
                      onClick={() => void handleCancel(model.id)}
                    >
                      {t('common.cancel', { defaultValue: 'Cancel' })}
                    </Button>
                  ) : (
                    <Button
                      size='small'
                      type={model.recommended ? 'primary' : 'secondary'}
                      icon={<Download theme='outline' size='14' />}
                      disabled={!canDirectDownload}
                      onClick={() => void handleDownload(model)}
                    >
                      {canDirectDownload
                        ? t('voice.modelSetup.download', { defaultValue: 'Download' })
                        : t('voice.modelSetup.external', { defaultValue: 'Manual setup' })}
                    </Button>
                  )}
                </div>
              </div>

              {isDownloading && <Progress percent={progress.percent} size='small' status='normal' showText />}

              {progress?.status === 'error' && (
                <Typography.Text type='error' className='text-12px'>
                  {progress.error || t('voice.modelSetup.error', { defaultValue: 'Download failed.' })}
                </Typography.Text>
              )}
            </div>
          );
        })}
      </div>
    </Modal>
  );
};
