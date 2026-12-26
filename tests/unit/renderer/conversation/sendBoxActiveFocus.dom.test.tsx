/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React, { StrictMode, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { layoutState } = vi.hoisted(() => ({
  layoutState: { isMobile: false },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    conversation: { responseStream: { on: vi.fn(() => vi.fn()) } },
    acpConversation: { responseStream: { on: vi.fn(() => vi.fn()) } },
    fs: {
      listAvailableSkills: { invoke: vi.fn().mockResolvedValue([]) },
      listWorkspaceFiles: { invoke: vi.fn().mockResolvedValue([]) },
    },
  },
}));

vi.mock('@/renderer/hooks/chat/useInputFocusRing', () => ({
  useInputFocusRing: () => ({
    activeBorderColor: 'var(--color-primary-6)',
    inactiveBorderColor: 'var(--color-border-2)',
    activeShadow: 'none',
  }),
}));

vi.mock('@/renderer/hooks/context/ConversationContext', () => ({
  useConversationContextSafe: () => ({
    conversation_id: 'sendbox-active-focus-conversation',
    type: 'acp',
  }),
}));

vi.mock('@/renderer/hooks/context/LayoutContext', () => ({
  useLayoutContext: () => ({ isMobile: layoutState.isMobile }),
}));

vi.mock('@/renderer/pages/conversation/Preview', () => ({
  usePreviewContext: () => ({
    setSendBoxHandler: vi.fn(),
    domSnippets: [],
    removeDomSnippet: vi.fn(),
    clearDomSnippets: vi.fn(),
  }),
}));

vi.mock('@/renderer/pages/conversation/Messages/hooks', () => ({
  useMessageList: () => [],
}));

vi.mock('@/renderer/hooks/file/useConversationExport', () => ({
  useConversationExport: () => ({
    isOpen: false,
    showMenu: false,
    step: 'menu',
    filename: '',
    pathPreview: '',
    menuItems: [],
    activeIndex: 0,
    loading: false,
    openExportFlow: vi.fn(),
    closeExportFlow: vi.fn(),
    handleKeyDown: vi.fn(),
    onSelectMenuItem: vi.fn(),
    setActiveIndex: vi.fn(),
    setFilename: vi.fn(),
    submitFilename: vi.fn(),
  }),
}));

vi.mock('@/renderer/components/chat/BtwOverlay/useBtwCommand', () => ({
  useBtwCommand: () => ({
    answer: '',
    question: '',
    isLoading: false,
    isOpen: false,
    ask: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

vi.mock('@/renderer/hooks/file/useDragUpload', () => ({
  useDragUpload: () => ({ isFileDragging: false, dragHandlers: {} }),
}));

vi.mock('@/renderer/hooks/file/usePasteService', () => ({
  usePasteService: () => ({ onPaste: vi.fn(), onFocus: vi.fn() }),
}));

vi.mock('@/renderer/hooks/file/useUploadState', () => ({
  useUploadState: () => ({ isUploading: false }),
}));

vi.mock('@/renderer/hooks/file/useAbortUploadsOnConversationChange', () => ({
  useAbortUploadsOnConversationChange: vi.fn(),
}));

vi.mock('@/renderer/hooks/system/useLiveTranscriptInsertion', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/renderer/hooks/system/useLiveTranscriptInsertion')>();
  return {
    ...actual,
    useLiveTranscriptInsertion: () => ({ handleLiveTranscript: vi.fn() }),
  };
});

vi.mock('@/renderer/utils/emitter', () => ({
  emitter: { emit: vi.fn() },
  useAddEventListener: vi.fn(),
}));

vi.mock('@/renderer/components/chat/BtwOverlay', () => ({ default: () => null }));
vi.mock('@/renderer/components/chat/SpeechInputButton', () => ({ default: () => null }));
vi.mock('@/renderer/components/media/UploadProgressBar', () => ({ default: () => null }));

import SendBox from '@/renderer/components/chat/SendBox';

const SendBoxHarness = ({
  active,
  onFocused,
  disabled,
  initialValue = '',
  onSend = vi.fn().mockResolvedValue(undefined),
  onAddToDraft,
  defaultMultiLine,
  lockMultiLine,
  rightTools,
  statusTools,
  sendButtonPrefix,
}: {
  active?: boolean;
  onFocused?: () => void;
  disabled?: boolean;
  initialValue?: string;
  onSend?: (message: string) => Promise<void | false>;
  onAddToDraft?: () => void;
  defaultMultiLine?: boolean;
  lockMultiLine?: boolean;
  rightTools?: React.ReactNode;
  statusTools?: React.ReactNode;
  sendButtonPrefix?: React.ReactNode;
}) => {
  const [value, setValue] = useState(initialValue);
  return (
    <SendBox
      value={value}
      onChange={setValue}
      onSend={onSend}
      active={active}
      onFocused={onFocused}
      disabled={disabled}
      onAddToDraft={onAddToDraft}
      defaultMultiLine={defaultMultiLine}
      lockMultiLine={lockMultiLine}
      rightTools={rightTools}
      statusTools={statusTools}
      sendButtonPrefix={sendButtonPrefix}
    />
  );
};

describe('SendBox active-controlled focus', () => {
  it('keeps Enter mapped to Send while Draft box has its own icon action', async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    const onAddToDraft = vi.fn();

    render(<SendBoxHarness initialValue='queued draft' onSend={onSend} onAddToDraft={onAddToDraft} />);
    fireEvent.click(screen.getByTestId('sendbox-add-to-draft-btn'));

    expect(onAddToDraft).toHaveBeenCalledTimes(1);
    expect(onSend).not.toHaveBeenCalled();

    const textarea = screen.getByTestId('sendbox-input');
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter' });

    expect(onSend).toHaveBeenCalledWith('queued draft');
  });

  it('restores the input when the parent blocks sending', async () => {
    const onSend = vi.fn().mockResolvedValue(false);

    render(<SendBoxHarness initialValue='blocked message' onSend={onSend} />);

    const textarea = screen.getByTestId('sendbox-input') as HTMLTextAreaElement;
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter' });

    expect(onSend).toHaveBeenCalledWith('blocked message');
    await waitFor(() => expect(textarea.value).toBe('blocked message'));
  });

  it('uses the platform primary Enter shortcut for Draft box without sending', () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    const onAddToDraft = vi.fn();

    render(<SendBoxHarness initialValue='save this for later' onSend={onSend} onAddToDraft={onAddToDraft} />);

    const textarea = screen.getByTestId('sendbox-input');
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter', ctrlKey: true });

    expect(onAddToDraft).toHaveBeenCalledTimes(1);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('focuses the textarea on mount when active is true (desktop)', async () => {
    layoutState.isMobile = false;
    render(<SendBoxHarness active={true} />);
    const textarea = screen.getByTestId('sendbox-input') as HTMLTextAreaElement;
    await waitFor(() => expect(textarea).toHaveFocus());
  });

  it('focuses on mount when active is omitted (default true, preserves single-conversation behavior)', async () => {
    layoutState.isMobile = false;
    render(<SendBoxHarness />);
    const textarea = screen.getByTestId('sendbox-input') as HTMLTextAreaElement;
    await waitFor(() => expect(textarea).toHaveFocus());
  });

  it('does NOT focus on mount when active is false', async () => {
    layoutState.isMobile = false;
    render(
      <div>
        <button type='button'>outside</button>
        <SendBoxHarness active={false} />
      </div>
    );
    const textarea = screen.getByTestId('sendbox-input') as HTMLTextAreaElement;
    screen.getByRole('button', { name: 'outside' }).focus();
    await waitFor(() => expect(screen.getByRole('button', { name: 'outside' })).toHaveFocus());
    expect(textarea).not.toHaveFocus();
  });

  it('does not force focus on mobile even when active', async () => {
    layoutState.isMobile = true;
    render(
      <div>
        <button type='button'>outside</button>
        <SendBoxHarness active={true} />
      </div>
    );
    const textarea = screen.getByTestId('sendbox-input') as HTMLTextAreaElement;
    screen.getByRole('button', { name: 'outside' }).focus();
    expect(textarea).not.toHaveFocus();
  });

  it('calls onFocused when the textarea gains focus', () => {
    layoutState.isMobile = false;
    const onFocused = vi.fn();
    render(<SendBoxHarness active={false} onFocused={onFocused} />);
    const textarea = screen.getByTestId('sendbox-input') as HTMLTextAreaElement;
    act(() => {
      textarea.focus();
    });
    expect(onFocused).toHaveBeenCalledTimes(1);
  });
});

describe('SendBox selection→focus downward effect', () => {
  it('focuses when active transitions false→true', async () => {
    layoutState.isMobile = false;
    const { rerender } = render(<SendBoxHarness active={false} />);
    const textarea = screen.getByTestId('sendbox-input') as HTMLTextAreaElement;
    expect(textarea).not.toHaveFocus();
    rerender(<SendBoxHarness active={true} />);
    await waitFor(() => expect(textarea).toHaveFocus());
  });

  it('focuses once textarea becomes enabled while active (warmup recovery)', async () => {
    layoutState.isMobile = false;
    const { rerender } = render(<SendBoxHarness active={true} disabled={true} />);
    const textarea = screen.getByTestId('sendbox-input') as HTMLTextAreaElement;
    expect(textarea).not.toHaveFocus();
    rerender(<SendBoxHarness active={true} disabled={false} />);
    await waitFor(() => expect(textarea).toHaveFocus());
  });

  it('does not move the caret if the box is already focused when it becomes active', async () => {
    layoutState.isMobile = false;
    const { rerender } = render(<SendBoxHarness active={false} initialValue='hello world' />);
    const textarea = screen.getByTestId('sendbox-input') as HTMLTextAreaElement;
    act(() => {
      textarea.focus();
      textarea.setSelectionRange(2, 2);
    });
    rerender(<SendBoxHarness active={true} initialValue='hello world' />);
    await waitFor(() => expect(textarea).toHaveFocus());
    expect(textarea.selectionStart).toBe(2);
  });

  it('never focuses while active stays false', async () => {
    layoutState.isMobile = false;
    render(
      <div>
        <button type='button'>outside</button>
        <SendBoxHarness active={false} />
      </div>
    );
    const textarea = screen.getByTestId('sendbox-input') as HTMLTextAreaElement;
    screen.getByRole('button', { name: 'outside' }).focus();
    await waitFor(() => expect(screen.getByRole('button', { name: 'outside' })).toHaveFocus());
    expect(textarea).not.toHaveFocus();
  });
});

describe('SendBox adaptive toolbar layout', () => {
  const originalResizeObserver = globalThis.ResizeObserver;

  afterEach(() => {
    globalThis.ResizeObserver = originalResizeObserver;
    layoutState.isMobile = false;
    vi.restoreAllMocks();
  });

  const installMockResizeObserver = () => {
    const callbacks = new Map<Element, ResizeObserverCallback>();
    const disconnect = vi.fn();

    class MockResizeObserver {
      private callback: ResizeObserverCallback;

      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }

      observe = vi.fn((target: Element) => {
        callbacks.set(target, this.callback);
      });

      unobserve = vi.fn((target: Element) => {
        callbacks.delete(target);
      });

      disconnect = disconnect;
    }

    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    const triggerWidth = (element: Element, width: number) => {
      const cb = callbacks.get(element);
      expect(cb).toBeDefined();
      act(() => {
        cb?.(
          [
            {
              target: element,
              contentRect: { width } as DOMRectReadOnly,
            } as ResizeObserverEntry,
          ],
          {} as ResizeObserver
        );
      });
    };

    return { triggerWidth, disconnect };
  };

  it('transitions across wide, compact, stacked, and narrow tiers with hysteresis, 0px guard, and ResizeObserver cleanup', async () => {
    layoutState.isMobile = false;
    const { triggerWidth, disconnect } = installMockResizeObserver();
    const onAddToDraft = vi.fn();

    const { unmount } = render(
      <SendBoxHarness
        initialValue='hello toolbar'
        defaultMultiLine
        lockMultiLine
        onAddToDraft={onAddToDraft}
        rightTools={<div data-testid='mock-pickers'>pickers</div>}
        statusTools={<span data-testid='mock-status-chip'>1.2k · $0.01</span>}
      />
    );

    const container = screen.getByTestId('sendbox-toolbar-container');

    triggerWidth(container, 900);
    expect(container).toHaveAttribute('data-toolbar-layout', 'wide');
    expect(screen.getByTestId('mock-status-chip')).toBeInTheDocument();
    expect(screen.getByTestId('sendbox-add-to-draft-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('sendbox-toolbar-overflow-btn')).not.toBeInTheDocument();

    // Inside ±12px deadband below 840 holds 'wide'
    triggerWidth(container, 830);
    expect(container).toHaveAttribute('data-toolbar-layout', 'wide');

    // Crossing below 840 - 12 transitions to 'compact'
    triggerWidth(container, 820);
    expect(container).toHaveAttribute('data-toolbar-layout', 'compact');

    // Crossing below 620 - 12 transitions to 'stacked'
    triggerWidth(container, 500);
    expect(container).toHaveAttribute('data-toolbar-layout', 'stacked');

    // Hidden tab (0px) preserves current mode
    triggerWidth(container, 0);
    expect(container).toHaveAttribute('data-toolbar-layout', 'stacked');

    // Crossing below 360 - 12 transitions to 'narrow' with overflow popover
    triggerWidth(container, 320);
    expect(container).toHaveAttribute('data-toolbar-layout', 'narrow');
    expect(screen.queryByTestId('sendbox-add-to-draft-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mock-status-chip')).not.toBeInTheDocument();

    const overflowBtn = screen.getByTestId('sendbox-toolbar-overflow-btn');
    fireEvent.click(overflowBtn);

    const overflowMenu = await screen.findByTestId('sendbox-toolbar-overflow-menu');
    expect(overflowMenu).toBeInTheDocument();
    expect(screen.getByTestId('mock-status-chip')).toBeInTheDocument();
    // Without sendButtonPrefix, only statusTools renders inside .sendbox-overflow-menu__item
    expect(overflowMenu.querySelectorAll('.sendbox-overflow-menu__item')).toHaveLength(1);

    fireEvent.click(screen.getByTestId('sendbox-overflow-draft-btn'));
    expect(onAddToDraft).toHaveBeenCalledTimes(1);

    // Send button stays inside trailing actions container at narrow width
    expect(screen.getByTestId('sendbox-send-btn').closest('.sendbox-actions')).not.toBeNull();

    // Widening back above 360 + 12 restores inline status & draft controls
    triggerWidth(container, 400);
    expect(container).toHaveAttribute('data-toolbar-layout', 'stacked');
    expect(screen.getByTestId('mock-status-chip')).toBeInTheDocument();
    expect(screen.getByTestId('sendbox-add-to-draft-btn')).toBeInTheDocument();

    unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('resolves initial deadband width accurately under React StrictMode', () => {
    layoutState.isMobile = false;
    installMockResizeObserver();
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 835,
      height: 40,
      top: 0,
      left: 0,
      bottom: 40,
      right: 835,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    render(
      <StrictMode>
        <SendBoxHarness defaultMultiLine lockMultiLine rightTools={<div>pickers</div>} />
      </StrictMode>
    );

    expect(screen.getByTestId('sendbox-toolbar-container')).toHaveAttribute('data-toolbar-layout', 'compact');
  });
});
