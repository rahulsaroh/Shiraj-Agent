/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ChatFileRef } from '@/common/types/chatFile';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { Button } from '@arco-design/web-react';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ExcelWorkspaceEditor } from '../excel';
import OfficeWatchViewer from './OfficeWatchViewer';

type ExcelPreviewProps = {
  fileRef?: ChatFileRef;
  file_path?: string;
  content?: string;
  workspace?: string;
};

const ExcelPreview: React.FC<ExcelPreviewProps> = (props) => {
  const { t } = useTranslation();
  const canUseInteractiveEditor =
    isElectronDesktop() && Boolean(props.file_path) && Boolean(window.electronAPI?.excelWorkspaceLoad);
  const [useWatchViewer, setUseWatchViewer] = useState(false);

  if (canUseInteractiveEditor && !useWatchViewer) {
    return (
      <ExcelWorkspaceEditor
        filePath={props.file_path}
        workspace={props.workspace}
        onSwitchToReadOnly={() => setUseWatchViewer(true)}
      />
    );
  }

  return (
    <div className='relative h-full w-full'>
      {canUseInteractiveEditor && (
        <div className='absolute right-12px top-10px z-30'>
          <Button size='mini' type='primary' onClick={() => setUseWatchViewer(false)}>
            {t('preview.excelEditor.switchToInteractive', { defaultValue: 'Interactive Editor' })}
          </Button>
        </div>
      )}
      <OfficeWatchViewer docType='excel' {...props} />
    </div>
  );
};

export default ExcelPreview;
