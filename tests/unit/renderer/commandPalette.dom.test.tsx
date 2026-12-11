/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * R4.3/R4.4: command palette filters and navigates on Enter, Ctrl/Cmd+K
 * toggles it, Ctrl/Cmd+/ opens the cheat sheet, and visited routes are
 * recorded as recents for the palette.
 */

import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { CommandPalette } from '@/renderer/components/command-palette/CommandPalette';
import { useCommandPalette } from '@/renderer/components/command-palette/useCommandPalette';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const LocationProbe: React.FC = () => {
  const location = useLocation();
  return <div data-testid='location-probe'>{location.pathname}</div>;
};

function renderPalette(): void {
  render(
    <MemoryRouter initialEntries={['/guid']}>
      <Routes>
        <Route
          path='*'
          element={
            <>
              <LocationProbe />
              <CommandPalette visible onClose={() => undefined} />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  );
}

describe('CommandPalette', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('filters commands by search text and navigates on Enter', async () => {
    renderPalette();
    const input = screen.getByPlaceholderText('common.commandPalette.searchPlaceholder');
    fireEvent.change(input, { target: { value: 'organization' } });

    const option = await screen.findByText('common.commandPalette.navigation.organization');
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(option).toBeTruthy());
    expect(screen.getByTestId('location-probe').textContent).toBe('/organization');
  });

  it('shows the no-results state when nothing matches', async () => {
    renderPalette();
    const input = screen.getByPlaceholderText('common.commandPalette.searchPlaceholder');
    fireEvent.change(input, { target: { value: 'zzz-no-such-command' } });
    expect(await screen.findByText('common.commandPalette.noResults')).toBeTruthy();
  });
});

describe('useCommandPalette', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  function renderPaletteHook(): ReturnType<typeof renderHook<ReturnType<typeof useCommandPalette>>> {
    return renderHook(() => useCommandPalette(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <MemoryRouter initialEntries={['/guid']}>{children}</MemoryRouter>
      ),
    });
  }

  it('toggles the palette with Ctrl+K and cheat sheet with Ctrl+/', () => {
    const { result } = renderPaletteHook();
    expect(result.current.commandPaletteOpen).toBe(false);

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(result.current.commandPaletteOpen).toBe(true);

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(result.current.commandPaletteOpen).toBe(false);

    fireEvent.keyDown(window, { key: '/', ctrlKey: true });
    expect(result.current.shortcutCheatSheetOpen).toBe(true);
  });

  it('records visited routes as palette recents', async () => {
    render(
      <MemoryRouter initialEntries={['/organization']}>
        <Routes>
          <Route path='*' element={<LocationProbeWithHook />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      const raw = localStorage.getItem('command-palette-recents');
      expect(raw).toContain('/organization');
    });
  });
});

const LocationProbeWithHook: React.FC = () => {
  useCommandPalette();
  return <LocationProbe />;
};
