/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect } from 'react';
import { abortUploads, type UploadSource } from './useUploadState';

/** Clean up only the departing conversation. Other panes can still be uploading. */
export function useAbortUploadsOnConversationChange(conversationId: string | undefined, source?: UploadSource): void {
  useEffect(() => {
    return () => abortUploads({ source, conversationId: conversationId ?? null });
  }, [conversationId, source]);
}
