import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { localFileRef } from '@/common/types/chatFile';
import { ipcBridge } from '@/common';
import type { TMessage } from '@/common/chat/chatLib';
import type { ToolMessage } from '@/common/chat/normalizeToolCall';
import MessageToolGroupSummary from '@/renderer/pages/conversation/Messages/components/MessageToolGroupSummary';

const { openPreview, resolvePreviewPayload } = vi.hoisted(() => ({
  openPreview: vi.fn(),
  resolvePreviewPayload: vi.fn(),
}));

vi.mock('@/renderer/pages/conversation/Preview', () => ({
  useOptionalPreviewContext: () => ({ openPreview }),
}));

vi.mock('@/renderer/utils/file/previewPayload', () => ({
  resolvePreviewPayload,
  upgradeFileRef: async (ref: unknown) => ref,
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    database: {
      getConversationMessage: {
        invoke: vi.fn(),
      },
    },
  },
}));

describe('MessageToolGroupSummary', () => {
  it.each([true, false])('opens an analyzed file from its chat workspace (exists: %s)', async (exists) => {
    openPreview.mockClear();
    if (exists) {
      resolvePreviewPayload.mockResolvedValueOnce({ content: '# Audit', oversized: false, sizeBytes: 7 });
    } else {
      resolvePreviewPayload.mockRejectedValueOnce(new Error('File missing'));
    }
    render(
      <MessageToolGroupSummary
        workspacePath={'X:\\Example Workspace\\Project'}
        messages={[
          {
            id: 'message-2',
            conversation_id: 'conversation-1',
            type: 'acp_tool_call',
            content: {
              update: {
                session_update: 'tool_call',
                tool_call_id: 'read-1',
                status: 'completed',
                title: 'read_file',
                kind: 'read',
                raw_input: { path: 'audits/report.md' },
              },
            },
          } as unknown as ToolMessage,
        ]}
      />
    );

    fireEvent.click(screen.getByText('Explored files'));
    fireEvent.click(screen.getByRole('button', { name: 'report.md' }));

    await waitFor(() => {
      expect(openPreview).toHaveBeenCalledWith(
        exists ? '# Audit' : '',
        'markdown',
        expect.objectContaining({
          fileRef: localFileRef('X:/Example Workspace/Project/audits/report.md'),
          ...(exists ? {} : { missingFile: true, editable: false }),
        })
      );
    });
  });

  it('loads full tool content when expanding a compact history item', async () => {
    const invoke = vi.mocked(ipcBridge.database.getConversationMessage.invoke);
    invoke.mockResolvedValue({
      id: 'message-1',
      conversation_id: 'conversation-1',
      type: 'acp_tool_call',
      content: {
        update: {
          session_update: 'tool_call',
          tool_call_id: 'tool-1',
          status: 'completed',
          title: 'rg',
          kind: 'search',
          raw_input: { pattern: 'needle', path: '.' },
          content: [{ type: 'content', content: { type: 'text', text: 'full output' } }],
        },
      },
    } as unknown as TMessage);

    render(
      <MessageToolGroupSummary
        messages={[
          {
            id: 'message-1',
            conversation_id: 'conversation-1',
            type: 'acp_tool_call',
            content: {
              _compact: {
                truncated: true,
                original_size: 90000,
                preview_chars: 4096,
              },
              update: {
                session_update: 'tool_call',
                tool_call_id: 'tool-1',
                status: 'completed',
                title: 'rg',
                kind: 'search',
                raw_input: { pattern: 'needle', path: '.' },
                content: [{ type: 'content', content: { type: 'text', text: 'preview' } }],
              },
            },
          } as unknown as ToolMessage,
        ]}
      />
    );

    fireEvent.click(screen.getByText('Explored files'));
    fireEvent.click(screen.getByText('"needle" in .'));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith({
        conversation_id: 'conversation-1',
        message_id: 'message-1',
      });
    });
    expect(await screen.findByText('full output')).toBeInTheDocument();
  });
});
