import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BROWSER_PANEL_MIN_WIDTH,
  getBrowserPanelMaxWidth,
  useBrowserPanelState,
} from '@renderer/pages/conversation/hooks/useBrowserPanelState';

describe('useBrowserPanelState', () => {
  const originalInnerWidth = window.innerWidth;

  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 1920,
    });
  });

  afterEach(() => {
    localStorage.clear();
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    });
  });

  it('computes max width as 80% of the viewport width', () => {
    expect(getBrowserPanelMaxWidth(1920)).toBe(1536);
    expect(getBrowserPanelMaxWidth(1440)).toBe(1152);
    expect(getBrowserPanelMaxWidth(1280)).toBe(1024);
    expect(getBrowserPanelMaxWidth(300)).toBe(BROWSER_PANEL_MIN_WIDTH);
  });

  it('updates maxBrowserWidth on window resize', () => {
    const { result } = renderHook(() => useBrowserPanelState('conversation:resize-test'));
    expect(result.current.maxBrowserWidth).toBe(1536);

    act(() => {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        writable: true,
        value: 1280,
      });
      window.dispatchEvent(new Event('resize'));
    });

    expect(result.current.maxBrowserWidth).toBe(1024);
  });

  it('persists browser open state in localStorage across unmount, remount, and app reload', () => {
    const first = renderHook(() => useBrowserPanelState('conversation:chat-1'));
    expect(first.result.current.isBrowserOpen).toBe(false);

    act(() => {
      first.result.current.setIsBrowserOpen(true);
    });
    expect(first.result.current.isBrowserOpen).toBe(true);
    expect(localStorage.getItem('aionui-browser-open:conversation:chat-1')).toBe('true');

    // Simulate navigating away to Settings or reloading the app
    first.unmount();

    // Simulate returning to the same chat after reload
    const second = renderHook(() => useBrowserPanelState('conversation:chat-1'));
    expect(second.result.current.isBrowserOpen).toBe(true);

    // Closing removes the persisted entry so it stays closed after reload
    act(() => {
      second.result.current.toggleBrowserOpen();
    });
    expect(second.result.current.isBrowserOpen).toBe(false);
    expect(localStorage.getItem('aionui-browser-open:conversation:chat-1')).toBeNull();
    second.unmount();

    const third = renderHook(() => useBrowserPanelState('conversation:chat-1'));
    expect(third.result.current.isBrowserOpen).toBe(false);
  });

  it('isolates persisted browser open state per conversation or team scope', () => {
    const chatA = renderHook(() => useBrowserPanelState('conversation:chat-a'));
    act(() => {
      chatA.result.current.setIsBrowserOpen(true);
    });

    const chatB = renderHook(() => useBrowserPanelState('conversation:chat-b'));
    expect(chatB.result.current.isBrowserOpen).toBe(false);

    const team = renderHook(() => useBrowserPanelState('team:team-1'));
    expect(team.result.current.isBrowserOpen).toBe(false);
  });

  it('persists the last visited browser URL in localStorage across reload', () => {
    const first = renderHook(() => useBrowserPanelState('conversation:url-test'));
    expect(first.result.current.browserUrl).toBe('https://www.google.com');

    act(() => {
      first.result.current.setBrowserUrl('https://github.com/aionui/aionui');
    });
    expect(first.result.current.browserUrl).toBe('https://github.com/aionui/aionui');
    expect(localStorage.getItem('aionui-browser-url:conversation:url-test')).toBe('https://github.com/aionui/aionui');

    // Non-http(s) URLs like about:blank do not overwrite the saved page
    act(() => {
      first.result.current.setBrowserUrl('about:blank');
    });
    expect(first.result.current.browserUrl).toBe('https://github.com/aionui/aionui');

    first.unmount();

    const second = renderHook(() => useBrowserPanelState('conversation:url-test'));
    expect(second.result.current.browserUrl).toBe('https://github.com/aionui/aionui');
  });
});
