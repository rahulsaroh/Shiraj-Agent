import { act, renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>{children}</SWRConfig>
);

describe('useSendBoxDraft persistence', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('persists draft text to localStorage and restores it after module reload', async () => {
    const mod1 = await import('@/renderer/hooks/chat/useSendBoxDraft');
    const useDraft1 = mod1.getSendBoxDraftHook('acp', {
      _type: 'acp',
      content: '',
      atPath: [],
      uploadFile: [],
    });

    const first = renderHook(() => useDraft1('conv-reload-1'), { wrapper });
    act(() => {
      first.result.current.mutate((prev) => ({
        ...prev,
        content: 'half-typed message before reload',
      }));
    });

    await waitFor(() => {
      expect(localStorage.getItem('aionui-sendbox-draft:acp:conv-reload-1')).not.toBeNull();
    });
    first.unmount();

    // Simulate full app reload by resetting modules (wipes in-memory Map)
    vi.resetModules();
    const mod2 = await import('@/renderer/hooks/chat/useSendBoxDraft');
    const useDraft2 = mod2.getSendBoxDraftHook('acp', {
      _type: 'acp',
      content: '',
      atPath: [],
      uploadFile: [],
    });

    const second = renderHook(() => useDraft2('conv-reload-1'), { wrapper });
    await waitFor(() => {
      expect(second.result.current.data?.content).toBe('half-typed message before reload');
    });

    // Clearing the draft removes the localStorage entry
    act(() => {
      second.result.current.mutate((prev) => ({
        ...prev,
        content: '',
      }));
    });

    await waitFor(() => {
      expect(localStorage.getItem('aionui-sendbox-draft:acp:conv-reload-1')).toBeNull();
    });
  });

  it('ignores corrupted localStorage draft entries', async () => {
    localStorage.setItem('aionui-sendbox-draft:aionrs:conv-bad', '{not-json');
    const mod = await import('@/renderer/hooks/chat/useSendBoxDraft');
    const useDraft = mod.getSendBoxDraftHook('aionrs', {
      _type: 'aionrs',
      content: '',
      atPath: [],
      uploadFile: [],
    });

    const { result } = renderHook(() => useDraft('conv-bad'), { wrapper });
    expect(result.current.data).toBeUndefined();
  });
});
