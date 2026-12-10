/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SpeechToTextConfig } from '@/common/types/provider/speech';
import { getSpeechInputErrorMessageKey, useSpeechInput } from '@/renderer/hooks/system/useSpeechInput';
import { setClientBusinessSetting } from '@/renderer/services/clientBusinessSettings';
import { Alert, Button, Upload } from '@arco-design/web-react';
import type { UploadItem } from '@arco-design/web-react/es/Upload';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isValidHttpUrl, type SpeechSource } from './speechSettingsUtils';

const MAX_TEST_RECORDING_MS = 5000;

type SpeechTestPanelProps = {
  config: SpeechToTextConfig;
  /** UI-selected service source; may differ from what the stored config derives to (e.g. custom with empty base_url). */
  source: SpeechSource;
};

type TestResult = {
  text: string;
  elapsedSeconds: string;
};

const SpeechTestPanel: React.FC<SpeechTestPanelProps> = ({ config, source }) => {
  const { t } = useTranslation();
  const startedAtRef = useRef(0);
  const fileTestSettingsRef = useRef<Promise<unknown> | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [result, setResult] = useState<TestResult | null>(null);

  const handleTranscript = useCallback((transcript: string) => {
    const elapsedSeconds = ((Date.now() - startedAtRef.current) / 1000).toFixed(1);
    setResult({ text: transcript, elapsedSeconds });
  }, []);

  const {
    availability,
    clearError,
    errorCode,
    errorMessage,
    startRecording,
    status,
    stopRecording,
    transcribeFile,
    recordingDurationMs,
  } = useSpeechInput({
    onTranscript: handleTranscript,
  });

  const isRecording = status === 'recording';
  const isTranscribing = status === 'transcribing';

  // Cap test recordings at MAX_TEST_RECORDING_MS.
  useEffect(() => {
    if (isRecording && recordingDurationMs >= MAX_TEST_RECORDING_MS) {
      stopRecording();
    }
  }, [isRecording, recordingDurationMs, stopRecording]);

  const validate = useCallback((): string | null => {
    if (source === 'custom') {
      if (!isValidHttpUrl(config.openai?.base_url ?? '')) {
        return t('settings.speechToTextBaseUrlInvalid');
      }
      return null;
    }
    const apiKey = source === 'deepgram' ? config.deepgram?.api_key : config.openai?.api_key;
    if (!apiKey?.trim()) {
      return t('settings.speechToTextTestMissingKey');
    }
    return null;
  }, [config, source, t]);

  const prepareTest = useCallback(() => {
    setResult(null);
    clearError();
    const error = validate();
    setValidationError(error);
    if (error) {
      return null;
    }

    // The backend /api/stt reads the persisted config, so flush before testing.
    return setClientBusinessSetting('tools.speechToText', config);
  }, [clearError, config, validate]);

  const handleTestClick = useCallback(async () => {
    if (isRecording) {
      stopRecording();
      return;
    }
    const settings = prepareTest();
    if (!settings) return;
    await settings;
    startedAtRef.current = Date.now();
    await startRecording();
  }, [isRecording, prepareTest, startRecording, stopRecording]);

  const handleFileChange = useCallback(
    async (fileList: UploadItem[]) => {
      const item = fileList[fileList.length - 1];
      const file = item?.originFile as File | undefined;
      const settings = fileTestSettingsRef.current;
      fileTestSettingsRef.current = null;
      if (!file || !settings) {
        return;
      }
      await settings;
      startedAtRef.current = Date.now();
      await transcribeFile(file);
    },
    [transcribeFile]
  );

  const buttonLabel = isRecording ? t('settings.speechToTextTestStop') : t('settings.speechToTextTest');
  const statusHint = isRecording
    ? t('settings.speechToTextTestRecording')
    : isTranscribing
      ? t('settings.speechToTextTestTranscribing')
      : availability === 'file'
        ? t('settings.speechToTextTestUploadHint')
        : null;

  return (
    <div className='mt-16px flex flex-col gap-8px'>
      <div className='flex items-center gap-12px'>
        {availability === 'file' ? (
          <Upload
            accept='audio/*'
            autoUpload={false}
            showUploadList={false}
            disabled={isTranscribing}
            fileList={[]}
            onChange={(files) => void handleFileChange(files)}
          >
            <Button
              type='outline'
              shape='round'
              loading={isTranscribing}
              onClick={(event) => {
                fileTestSettingsRef.current = prepareTest();
                if (!fileTestSettingsRef.current) event.stopPropagation();
              }}
            >
              {buttonLabel}
            </Button>
          </Upload>
        ) : (
          <Button type='outline' shape='round' loading={isTranscribing} onClick={() => void handleTestClick()}>
            {buttonLabel}
          </Button>
        )}
        {statusHint && <span className='text-13px text-t-secondary'>{statusHint}</span>}
      </div>
      {validationError && <Alert type='warning' content={validationError} />}
      {errorCode && (
        <Alert
          type='error'
          content={
            errorMessage?.trim()
              ? `${t(getSpeechInputErrorMessageKey(errorCode))}: ${errorMessage}`
              : t(getSpeechInputErrorMessageKey(errorCode))
          }
        />
      )}
      {result && (
        <Alert
          type='success'
          content={
            <span>
              {t('settings.speechToTextTestResult')} (
              {t('settings.speechToTextTestElapsed', { seconds: result.elapsedSeconds })}): {result.text}
            </span>
          }
        />
      )}
    </div>
  );
};

export default SpeechTestPanel;
