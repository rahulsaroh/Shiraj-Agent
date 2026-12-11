/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import { isPrimaryApplicationShortcut } from '@/renderer/utils/ui/keyboardShortcuts';

export type UseCommandPaletteReturn = {
  commandPaletteOpen: boolean;
  shortcutCheatSheetOpen: boolean;
  openCommandPalette: () => void;
  closeCommandPalette: () => void;
  openShortcutCheatSheet: () => void;
  closeShortcutCheatSheet: () => void;
};

/**
 * Hook to manage command palette and shortcut cheat sheet visibility.
 * Listens for Ctrl/Cmd+K to open command palette and Ctrl/Cmd+/ to open shortcut cheat sheet.
 */
export const useCommandPalette = (): UseCommandPaletteReturn => {
  const location = useLocation();
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [shortcutCheatSheetOpen, setShortcutCheatSheetOpen] = useState(false);

  const openCommandPalette = useCallback(() => {
    setCommandPaletteOpen(true);
  }, []);

  const closeCommandPalette = useCallback(() => {
    setCommandPaletteOpen(false);
  }, []);

  const openShortcutCheatSheet = useCallback(() => {
    setShortcutCheatSheetOpen(true);
  }, []);

  const closeShortcutCheatSheet = useCallback(() => {
    setShortcutCheatSheetOpen(false);
  }, []);

  useEffect(() => {
    const route = location.pathname;
    if (!route || route === '/') return;
    try {
      const raw = localStorage.getItem('command-palette-recents');
      const existing: unknown = raw ? JSON.parse(raw) : [];
      const list = Array.isArray(existing) ? existing.filter((p): p is string => typeof p === 'string') : [];
      const next = [route, ...list.filter((p) => p !== route)].slice(0, 5);
      localStorage.setItem('command-palette-recents', JSON.stringify(next));
    } catch {
      // storage unavailable (private mode) — recents are best-effort
    }
  }, [location.pathname]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // Ctrl/Cmd+K opens command palette
      if (isPrimaryApplicationShortcut(event, { key: 'k', targetGuard: 'embedded-editor' })) {
        event.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
        return;
      }

      // Ctrl/Cmd+/ opens shortcut cheat sheet
      if (isPrimaryApplicationShortcut(event, { key: '/', targetGuard: 'embedded-editor' })) {
        event.preventDefault();
        setShortcutCheatSheetOpen((prev) => !prev);
        return;
      }

      // Escape closes both
      if (event.key === 'Escape') {
        if (commandPaletteOpen) {
          setCommandPaletteOpen(false);
        } else if (shortcutCheatSheetOpen) {
          setShortcutCheatSheetOpen(false);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [commandPaletteOpen, shortcutCheatSheetOpen]);

  return {
    commandPaletteOpen,
    shortcutCheatSheetOpen,
    openCommandPalette,
    closeCommandPalette,
    openShortcutCheatSheet,
    closeShortcutCheatSheet,
  };
};
