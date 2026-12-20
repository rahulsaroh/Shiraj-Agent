/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Regression test for #3656: a message with many attached files stretched the
 * chat area and produced a page-level horizontal scrollbar. The fix bounds the
 * HorizontalFileList to the available conversation width so the inner strip
 * scrolls instead of the whole chat area widening.
 */

import React from 'react';
import { act, render, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { trackUpload, useUploadState } from '@/renderer/hooks/file/useUploadState';
import { useAbortUploadsOnConversationChange } from '@/renderer/hooks/file/useAbortUploadsOnConversationChange';
import UploadProgressBar from '@/renderer/components/media/UploadProgressBar';
import HorizontalFileList from '@/renderer/components/media/HorizontalFileList';

describe('HorizontalFileList width bounding (#3656)', () => {
  it('bounds the root and scroll container so the strip can shrink and scroll internally', () => {
    const { container } = render(
      <HorizontalFileList>
        <div>file-a</div>
        <div>file-b</div>
        <div>file-c</div>
      </HorizontalFileList>
    );

    // Root wrapper must allow shrinking below content size.
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('min-w-0');
    expect(root.className).toContain('max-w-full');

    // Inner scroll container keeps horizontal scroll and is width-bounded so
    // overflowing files scroll inside the strip rather than stretching layout.
    const scrollContainer = root.firstElementChild as HTMLElement;
    expect(scrollContainer.className).toContain('overflow-x-auto');
    expect(scrollContainer.className).toContain('min-w-0');
    expect(scrollContainer.className).toContain('max-w-full');
    expect(scrollContainer.className).toContain('w-full');
  });
});

function UploadPane({ id }: { id: string }) {
  useAbortUploadsOnConversationChange(id, 'sendbox');
  const { isUploading } = useUploadState('sendbox', id);
  return (
    <div data-testid={id} aria-busy={isUploading}>
      <UploadProgressBar source='sendbox' conversationId={id} />
    </div>
  );
}

describe('side-by-side upload controls', () => {
  it('keeps filenames, send blocking and cancellation local to the originating pane', () => {
    const view = render(
      <>
        <UploadPane id='left' />
        <UploadPane id='right' />
      </>
    );
    const leftAbort = vi.fn();
    const rightAbort = vi.fn();
    const start = (id: string, onAbort: () => void) =>
      trackUpload(100, { source: 'sendbox', name: id + '.png', conversationId: id, onAbort });
    let left!: ReturnType<typeof start>;
    let right!: ReturnType<typeof start>;
    act(() => {
      left = start('left', leftAbort);
    });
    try {
      expect(within(view.getByTestId('left')).getByText('left.png')).toBeTruthy();
      expect(view.getByTestId('right')).toHaveAttribute('aria-busy', 'false');
      expect(within(view.getByTestId('right')).queryByText('left.png')).toBeNull();
      act(() => {
        right = start('right', rightAbort);
      });
      view.rerender(
        <>
          <UploadPane id='replacement' />
          <UploadPane id='right' />
        </>
      );
      expect(leftAbort).toHaveBeenCalledOnce();
      expect(rightAbort).not.toHaveBeenCalled();
      expect(within(view.getByTestId('right')).getByText('right.png')).toBeTruthy();
    } finally {
      act(() => {
        left.finish();
        right?.finish();
      });
      view.unmount();
    }
  });
});
