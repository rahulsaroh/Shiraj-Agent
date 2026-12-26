/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useToolbarLayout } from '@/renderer/components/chat/SendBox/useToolbarLayout';
import { TOOLBAR_BREAKPOINTS, TOOLBAR_HYSTERESIS_PX } from '@/renderer/components/chat/SendBox/toolbarLayout';

type ResizeCallback = (entries: ResizeObserverEntry[]) => void;

class MockResizeObserver {
  static instances: MockResizeObserver[] = [];
  callback: ResizeCallback;
  observed: Element[] = [];
  disconnected = false;

  constructor(callback: ResizeCallback) {
    this.callback = callback;
    MockResizeObserver.instances.push(this);
  }

  observe(element: Element) {
    this.observed.push(element);
  }

  unobserve(element: Element) {
    this.observed = this.observed.filter((item) => item !== element);
  }

  disconnect() {
    this.disconnected = true;
    this.observed = [];
  }

  trigger(width: number) {
    const target = this.observed[0];
    if (!target) return;
    this.callback([
      {
        target,
        contentRect: { width, height: 40 } as DOMRectReadOnly,
      } as ResizeObserverEntry,
    ]);
  }
}

const Harness: React.FC<{ enabled?: boolean; initialWidth?: number }> = ({ enabled = true, initialWidth = 0 }) => {
  const { containerRef, mode } = useToolbarLayout(enabled);
  const attachRef = (node: HTMLDivElement | null) => {
    if (node && initialWidth > 0) {
      node.getBoundingClientRect = () => ({ width: initialWidth, height: 40 }) as DOMRect;
    }
    (containerRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
  };
  return (
    <div ref={attachRef} data-testid='toolbar-harness' data-toolbar-layout={mode}>
      {mode}
    </div>
  );
};

describe('useToolbarLayout', () => {
  const originalResizeObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    MockResizeObserver.instances = [];
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    cleanup();
    globalThis.ResizeObserver = originalResizeObserver;
  });

  it('transitions smoothly across wide, compact, stacked, and narrow widths with hysteresis', () => {
    render(<Harness initialWidth={1000} />);
    const el = screen.getByTestId('toolbar-harness');
    expect(el).toHaveAttribute('data-toolbar-layout', 'wide');

    const observer = MockResizeObserver.instances[0];
    expect(observer).toBeDefined();

    // Inside deadband below wide breakpoint -> stays wide
    act(() => {
      observer.trigger(TOOLBAR_BREAKPOINTS.wide - TOOLBAR_HYSTERESIS_PX);
    });
    expect(el).toHaveAttribute('data-toolbar-layout', 'wide');

    // Crosses below hysteresis -> switches to compact
    act(() => {
      observer.trigger(TOOLBAR_BREAKPOINTS.wide - TOOLBAR_HYSTERESIS_PX - 1);
    });
    expect(el).toHaveAttribute('data-toolbar-layout', 'compact');

    // Growing back slightly past breakpoint stays compact until +hysteresis
    act(() => {
      observer.trigger(TOOLBAR_BREAKPOINTS.wide + TOOLBAR_HYSTERESIS_PX - 1);
    });
    expect(el).toHaveAttribute('data-toolbar-layout', 'compact');

    // Shrinks to stacked then narrow
    act(() => {
      observer.trigger(500);
    });
    expect(el).toHaveAttribute('data-toolbar-layout', 'stacked');

    act(() => {
      observer.trigger(320);
    });
    expect(el).toHaveAttribute('data-toolbar-layout', 'narrow');

    // Growing back above wide + hysteresis restores wide
    act(() => {
      observer.trigger(TOOLBAR_BREAKPOINTS.wide + TOOLBAR_HYSTERESIS_PX);
    });
    expect(el).toHaveAttribute('data-toolbar-layout', 'wide');
  });

  it('ignores 0px reports from hidden containers so inactive tabs do not collapse to narrow', () => {
    render(<Harness initialWidth={960} />);
    const el = screen.getByTestId('toolbar-harness');
    expect(el).toHaveAttribute('data-toolbar-layout', 'wide');

    act(() => {
      MockResizeObserver.instances[0].trigger(0);
    });
    expect(el).toHaveAttribute('data-toolbar-layout', 'wide');
  });

  it('falls back safely to wide when ResizeObserver is unavailable', () => {
    // Simulate environment without ResizeObserver
    (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver = undefined;

    render(<Harness initialWidth={0} />);
    expect(screen.getByTestId('toolbar-harness')).toHaveAttribute('data-toolbar-layout', 'wide');
  });

  it('disconnects the observer on unmount', () => {
    const { unmount } = render(<Harness initialWidth={900} />);
    const observer = MockResizeObserver.instances[0];
    expect(observer.disconnected).toBe(false);
    unmount();
    expect(observer.disconnected).toBe(true);
  });
});

// Component-level test verifying SendBox overflow menu and Send/Stop placement in narrow mode
vi.mock('@/common', () => ({
  ipcBridge: {
    fs: {
      listAvailableSkills: { invoke: vi.fn().mockResolvedValue([]) },
    },
    conversation: {
      listWorkspaceFiles: { invoke: vi.fn().mockResolvedValue([]) },
    },
  },
}));
vi.mock('@/renderer/hooks/context/LayoutContext', () => ({
  useLayoutContext: () => ({ isMobile: false }),
}));
vi.mock('@/renderer/hooks/context/ConversationContext', () => ({
  useConversationContextSafe: () => null,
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
vi.mock('@/renderer/hooks/file/useUploadState', () => ({
  useUploadState: () => ({ isUploading: false }),
}));
vi.mock('@/renderer/hooks/file/useAbortUploadsOnConversationChange', () => ({
  useAbortUploadsOnConversationChange: vi.fn(),
}));
vi.mock('@/renderer/hooks/file/useConversationExport', () => ({
  useConversationExport: () => ({
    isOpen: false,
    step: 'idle',
    menuItems: [],
    activeIndex: 0,
    loading: false,
    setActiveIndex: vi.fn(),
    onSelectMenuItem: vi.fn(),
    openExportFlow: vi.fn(),
    close: vi.fn(),
  }),
}));
vi.mock('@/renderer/components/chat/BtwOverlay', () => ({ default: () => null }));
vi.mock('@/renderer/components/chat/BtwOverlay/useBtwCommand', () => ({
  useBtwCommand: () => ({ isOpen: false, isLoading: false, answer: '', question: '', dismiss: vi.fn() }),
}));
vi.mock('@/renderer/components/chat/SpeechInputButton', () => ({
  default: () => <span data-testid='mock-speech-btn' />,
}));
vi.mock('@/renderer/components/chat/JarvisVoiceButton', () => ({
  default: () => <span data-testid='mock-jarvis-btn' />,
}));
vi.mock('@/renderer/components/media/UploadProgressBar', () => ({ default: () => null }));
vi.mock('@/renderer/pages/conversation/explorer/search/useProjectMentionSearch', () => ({
  useProjectMentionSearch: () => ({ active: false, items: [], loading: false, peNames: {} }),
}));
vi.mock('@/renderer/hooks/chat/useSessionMentionSearch', () => ({
  useSessionMentionSearch: () => ({ items: [], loading: false, loadMore: vi.fn() }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key,
    i18n: { language: 'en-US' },
  }),
}));

import SendBox from '@/renderer/components/chat/SendBox';

describe('SendBox adaptive toolbar rendering', () => {
  const originalResizeObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    MockResizeObserver.instances = [];
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    cleanup();
    globalThis.ResizeObserver = originalResizeObserver;
  });

  it('renders statusTools inline in wide mode and moves secondary controls into the overflow menu in narrow mode', () => {
    const onAddToDraft = vi.fn();
    render(
      <SendBox
        value='hello world'
        onChange={vi.fn()}
        onSend={vi.fn().mockResolvedValue(undefined)}
        onAddToDraft={onAddToDraft}
        defaultMultiLine
        lockMultiLine
        tools={<span data-testid='left-plus'>+</span>}
        rightTools={<span data-testid='picker-group'>pickers</span>}
        statusTools={<span data-testid='token-cost-chip'>43.9K · ~$0.18</span>}
      />
    );

    const toolbarContainer = screen.getByTestId('sendbox-toolbar-container');
    expect(toolbarContainer).toHaveAttribute('data-toolbar-layout', 'wide');
    expect(screen.getByTestId('token-cost-chip')).toBeInTheDocument();
    expect(screen.getByTestId('sendbox-add-to-draft-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('sendbox-toolbar-overflow-btn')).not.toBeInTheDocument();
    expect(screen.getByTestId('sendbox-send-btn')).toBeInTheDocument();

    // Resize below narrow threshold
    act(() => {
      MockResizeObserver.instances[0]?.trigger(300);
    });

    expect(toolbarContainer).toHaveAttribute('data-toolbar-layout', 'narrow');
    expect(screen.getByTestId('sendbox-toolbar-overflow-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('sendbox-add-to-draft-btn')).not.toBeInTheDocument();
    // Send button and voice controls remain pinned in the bottom-right actions bar
    expect(screen.getByTestId('sendbox-send-btn')).toBeInTheDocument();
    expect(screen.getByTestId('mock-jarvis-btn')).toBeInTheDocument();

    // Clicking the overflow button opens the popover with the token chip and draft action
    fireEvent.click(screen.getByTestId('sendbox-toolbar-overflow-btn'));
    expect(screen.getByTestId('sendbox-toolbar-overflow-menu')).toBeInTheDocument();
    expect(screen.getByTestId('token-cost-chip')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('sendbox-overflow-draft-btn'));
    expect(onAddToDraft).toHaveBeenCalledTimes(1);
  });
});
