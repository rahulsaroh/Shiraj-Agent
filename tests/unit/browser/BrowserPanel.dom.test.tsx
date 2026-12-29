import React, { act } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BrowserPanel from '@renderer/pages/conversation/components/BrowserPanel';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

// Mock @/common/config/constants for alias resolution in test env
vi.mock('@/common/config/constants', () => ({
  BROWSER_SESSION_PARTITION: 'persist:aionui-browser',
}));

const reportBrowserWebContentsIdMock = vi.fn().mockResolvedValue({ success: true });

vi.mock('@/common', () => ({
  ipcBridge: {
    application: {
      reportBrowserWebContentsId: {
        invoke: (...args: unknown[]) => reportBrowserWebContentsIdMock(...args),
      },
    },
  },
}));

describe('BrowserPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    reportBrowserWebContentsIdMock.mockResolvedValue({ success: true });
    window.electronAPI = {
      browserClick: vi.fn().mockResolvedValue({ success: true }),
      browserNavigate: vi.fn().mockResolvedValue({ success: true, url: 'https://example.com' }),
      browserScreenshot: vi.fn().mockResolvedValue({ success: true }),
      browserScroll: vi.fn().mockResolvedValue({ success: true }),
      browserType: vi.fn().mockResolvedValue({ success: true }),
      captureFeedbackScreenshot: vi.fn(),
      collectFeedbackLogs: vi.fn(),
      emit: vi.fn(),
      getPathForFile: vi.fn(),
      logFeedbackEvent: vi.fn(),
      on: vi.fn(),
      recoverCorruptedDatabase: vi.fn(),
    };
  });

  it('renders with display:none when visible is false (preserves webview state)', () => {
    const { container } = render(<BrowserPanel visible={false} />);
    const root = container.firstChild as HTMLElement;
    // Improvement 3: panel stays mounted but hidden via CSS to preserve session/scroll state
    expect(root).not.toBeNull();
    expect(root.style.display).toBe('none');
  });

  it('renders address bar, buttons, and webview when visible is true', () => {
    const onClose = vi.fn();
    const { container } = render(<BrowserPanel initialUrl='https://example.com' onClose={onClose} visible={true} />);

    const root = container.firstChild as HTMLElement;
    expect(root.style.display).not.toBe('none');
    expect(screen.getByRole('textbox')).toBeDefined();
    const webview = container.querySelector('webview');
    expect(webview).toBeDefined();
    // Partition now comes from BROWSER_SESSION_PARTITION constant
    expect(webview?.getAttribute('partition')).toBe('persist:aionui-browser');
    expect(webview?.getAttribute('src')).toBe('https://example.com');
    // Webview must use flex/inline-flex (not display:block) so Electron's internal shadow iframe fills the full height
    expect((webview as HTMLElement)?.style.display).toBe('inline-flex');
    expect(webview?.className).not.toContain('block');
  });

  it('handles address bar input and navigation', async () => {
    render(<BrowserPanel initialUrl='https://example.com' visible={true} />);
    const input = screen.getByRole('textbox');
    await act(async () => {
      fireEvent.change(input, { target: { value: 'https://test.com' } });
      fireEvent.keyDown(input, { code: 'Enter', key: 'Enter' });
    });
    expect(window.electronAPI?.browserNavigate).toHaveBeenCalledWith('https://test.com');
  });

  it('reports its webContentsId to the CDP bridge when visible and on dom-ready', async () => {
    const { container, rerender } = render(<BrowserPanel initialUrl='https://example.com' visible={false} />);
    const webview = container.querySelector('webview') as (HTMLElement & { getWebContentsId?: () => number }) | null;
    expect(webview).not.toBeNull();
    webview!.getWebContentsId = vi.fn().mockReturnValue(42);

    // Hidden panel must not steal the active CDP bridge target
    expect(reportBrowserWebContentsIdMock).not.toHaveBeenCalled();

    // Becoming visible attaches the webview
    rerender(<BrowserPanel initialUrl='https://example.com' visible={true} />);
    expect(reportBrowserWebContentsIdMock).toHaveBeenCalledWith({ webContentsId: 42 });

    // dom-ready re-reports after navigation / profile switch
    reportBrowserWebContentsIdMock.mockClear();
    await act(async () => {
      webview!.dispatchEvent(new Event('dom-ready'));
    });
    expect(reportBrowserWebContentsIdMock).toHaveBeenCalledWith({ webContentsId: 42 });
  });
});
