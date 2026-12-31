/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Input } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { prepareSplitViewForLeftNavigation } from '@/renderer/pages/conversation/splitViewStore';
import * as Icons from '@icon-park/react';

const { Search } = Icons;

type Command = {
  id: string;
  label: string;
  description?: string;
  icon: React.ReactNode;
  keywords: string[];
  action: () => void;
  category: string;
};

type CommandPaletteProps = {
  visible: boolean;
  onClose: () => void;
  onOpenShortcutCheatSheet?: () => void;
};

export const CommandPalette: React.FC<CommandPaletteProps> = ({ visible, onClose, onOpenShortcutCheatSheet }) => {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  // Build command list
  const commands = useMemo<Command[]>(() => {
    const recentRoutes: string[] = (() => {
      try {
        const raw = localStorage.getItem('command-palette-recents');
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === 'string') : [];
      } catch {
        return [];
      }
    })();
    const recentCommands: Command[] = recentRoutes
      .filter((route) => route !== '/guid')
      .slice(0, 5)
      .map((route) => ({
        id: `recent-${route}`,
        label: route,
        icon: <Icons.Time size={16} />,
        keywords: ['recent', route],
        action: () => navigate(route),
        category: t('common.orgStates.recentChats'),
      }));
    const cmdList: Command[] = [
      ...recentCommands,
      // Navigation
      {
        id: 'nav-guid',
        label: t('common.commandPalette.navigation.newChat'),
        description: t('common.commandPalette.navigation.newChatDescription'),
        icon: <Icons.Plus size={16} />,
        keywords: ['new', 'chat', 'conversation', 'guid'],
        action: () => {
          prepareSplitViewForLeftNavigation(location.pathname);
          void navigate('/guid');
        },
        category: t('common.commandPalette.categories.navigation'),
      },
      {
        id: 'nav-organization',
        label: t('common.commandPalette.navigation.organization'),
        description: t('common.commandPalette.navigation.organizationDescription'),
        icon: <Icons.NetworkTree size={16} />,
        keywords: ['organization', 'org', 'canvas', 'command center'],
        action: () => navigate('/organization'),
        category: t('common.commandPalette.categories.navigation'),
      },
      {
        id: 'nav-scheduled',
        label: t('common.commandPalette.navigation.scheduled'),
        description: t('common.commandPalette.navigation.scheduledDescription'),
        icon: <Icons.AlarmClock size={16} />,
        keywords: ['scheduled', 'automation', 'cron'],
        action: () => navigate('/scheduled'),
        category: t('common.commandPalette.categories.navigation'),
      },
      {
        id: 'nav-assistants',
        label: t('common.commandPalette.navigation.assistants'),
        description: t('common.commandPalette.navigation.assistantsDescription'),
        icon: <Icons.Peoples size={16} />,
        keywords: ['assistants', 'agents', 'team'],
        action: () => navigate('/assistants'),
        category: t('common.commandPalette.categories.navigation'),
      },
      {
        id: 'nav-approvals',
        label: t('common.commandPalette.navigation.approvals'),
        description: t('common.commandPalette.navigation.approvalsDescription'),
        icon: <Icons.CheckOne size={16} />,
        keywords: ['approvals', 'inbox', 'pending'],
        action: () => navigate('/approvals'),
        category: t('common.commandPalette.categories.navigation'),
      },
      {
        id: 'nav-settings',
        label: t('common.commandPalette.navigation.settings'),
        description: t('common.commandPalette.navigation.settingsDescription'),
        icon: <Icons.Setting size={16} />,
        keywords: ['settings', 'preferences', 'config'],
        action: () => navigate('/settings/agent'),
        category: t('common.commandPalette.categories.navigation'),
      },
      // Root CEO
      {
        id: 'ceo-open',
        label: t('common.commandPalette.ceo.openChat'),
        description: t('common.commandPalette.ceo.openChatDescription'),
        icon: <Icons.User size={16} />,
        keywords: ['ceo', 'root ceo', 'talk to ceo', 'directive'],
        action: () => {
          navigate('/organization');
          // The org store will handle opening CEO chat - we use a custom event
          window.dispatchEvent(new CustomEvent('open-ceo-chat'));
        },
        category: t('common.commandPalette.categories.actions'),
      },
      {
        id: 'ceo-new-task',
        label: t('common.commandPalette.ceo.newTask'),
        description: t('common.commandPalette.ceo.newTaskDescription'),
        icon: <Icons.Checklist size={16} />,
        keywords: ['new task', 'create task', 'add task'],
        action: () => {
          navigate('/organization');
          window.dispatchEvent(new CustomEvent('open-new-task'));
        },
        category: t('common.commandPalette.categories.actions'),
      },
      // Slash commands hint
      {
        id: 'slash-commands',
        label: t('common.commandPalette.slashCommands.title'),
        description: t('common.commandPalette.slashCommands.description'),
        icon: <Icons.Code size={16} />,
        keywords: ['slash', 'commands', '/'],
        action: () => {
          onClose();
          // Focus the chat input - it will show slash menu when typing /
          const input = document.querySelector(
            'textarea[placeholder*="message" i], textarea[placeholder*="Message" i]'
          );
          if (input) {
            (input as HTMLTextAreaElement).focus();
          }
        },
        category: t('common.commandPalette.categories.help'),
      },
      // Settings search
      {
        id: 'settings-search-agent',
        label: t('common.commandPalette.settings.agent'),
        description: t('common.commandPalette.settings.agentDescription'),
        icon: <Icons.Setting size={16} />,
        keywords: ['settings', 'agent', 'model'],
        action: () => navigate('/settings/agent'),
        category: t('common.commandPalette.categories.settings'),
      },
      {
        id: 'settings-search-appearance',
        label: t('common.commandPalette.settings.appearance'),
        description: t('common.commandPalette.settings.appearanceDescription'),
        icon: <Icons.Paint size={16} />,
        keywords: ['settings', 'appearance', 'theme', 'dark', 'light'],
        action: () => navigate('/settings/appearance'),
        category: t('common.commandPalette.categories.settings'),
      },
      {
        id: 'settings-search-system',
        label: t('common.commandPalette.settings.system'),
        description: t('common.commandPalette.settings.systemDescription'),
        icon: <Icons.Computer size={16} />,
        keywords: ['settings', 'system', 'general'],
        action: () => navigate('/settings/system'),
        category: t('common.commandPalette.categories.settings'),
      },
      // Shortcut cheat sheet
      {
        id: 'shortcuts',
        label: t('common.commandPalette.shortcuts.title'),
        description: t('common.commandPalette.shortcuts.description'),
        icon: <Icons.Keyboard size={16} />,
        keywords: ['shortcuts', 'keyboard', 'help', 'cheat sheet'],
        action: () => {
          onClose();
          onOpenShortcutCheatSheet?.();
        },
        category: t('common.commandPalette.categories.help'),
      },
    ];

    return cmdList;
  }, [t, navigate, onOpenShortcutCheatSheet, onClose]);

  // Filter commands based on search
  const filteredCommands = useMemo(() => {
    if (!search.trim()) {
      return commands;
    }

    const query = search.toLowerCase().trim();
    return commands.filter(
      (cmd) =>
        cmd.label.toLowerCase().includes(query) ||
        cmd.description?.toLowerCase().includes(query) ||
        cmd.keywords.some((k) => k.toLowerCase().includes(query))
    );
  }, [commands, search]);

  // Group commands by category
  const groupedCommands = useMemo(() => {
    const groups = new Map<string, Command[]>();
    filteredCommands.forEach((cmd) => {
      const category = cmd.category;
      if (!groups.has(category)) {
        groups.set(category, []);
      }
      groups.get(category)!.push(cmd);
    });
    return Array.from(groups.entries()).map(([category, cmds]) => ({ category, commands: cmds }));
  }, [filteredCommands]);

  // Flat list for keyboard navigation
  const flatCommands = useMemo(() => {
    return groupedCommands.flatMap((group) => group.commands);
  }, [groupedCommands]);

  // Reset selected index when search changes
  useEffect(() => {
    setSelectedIndex(0);
  }, [search]);

  // Focus input when opened; remember the invoker so Escape/close returns
  // focus there instead of dropping to <body> (W5 SR/keyboard pass).
  const returnFocusRef = useRef<Element | null>(null);
  useEffect(() => {
    if (visible) {
      returnFocusRef.current = document.activeElement;
      setSearch('');
      setSelectedIndex(0);
    } else if (returnFocusRef.current instanceof HTMLElement) {
      returnFocusRef.current.focus();
      returnFocusRef.current = null;
    }
  }, [visible]);

  // Keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => Math.min(prev + 1, flatCommands.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => Math.max(prev - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const cmd = flatCommands[selectedIndex];
      if (cmd) {
        cmd.action();
        onClose();
      }
    } else if (e.key === 'Escape') {
      onClose();
    }
  };

  // Scroll selected item into view
  useEffect(() => {
    if (listRef.current) {
      const selectedEl = listRef.current.querySelector(`[data-index="${selectedIndex}"]`);
      if (selectedEl) {
        selectedEl.scrollIntoView({ block: 'nearest' });
      }
    }
  }, [selectedIndex]);

  if (!visible) return null;

  let flatIndex = -1;

  return (
    <Modal
      visible={visible}
      onCancel={onClose}
      footer={null}
      closable={false}
      maskClosable
      style={{ top: '10vh' }}
      unmountOnExit
      title={t('common.commandPalette.searchPlaceholder')}
    >
      <div className='command-palette'>
        <div className='flex items-center gap-8px mb-12px'>
          <Search size={18} />
          <Input
            value={search}
            onChange={setSearch}
            placeholder={t('common.commandPalette.searchPlaceholder')}
            onKeyDown={handleKeyDown}
            style={{ border: 'none', boxShadow: 'none' }}
            autoFocus
          />
        </div>

        <div
          ref={listRef}
          className='max-h-[400px] overflow-y-auto'
          tabIndex={0}
          aria-label={t('common.commandPalette.searchPlaceholder')}
        >
          {flatCommands.length === 0 ? (
            <div className='text-center py-24px text-t-secondary'>{t('common.commandPalette.noResults')}</div>
          ) : (
            groupedCommands.map((group) => (
              <div key={group.category} className='mb-12px'>
                <div className='text-12px font-semibold text-t-secondary px-8px py-4px uppercase tracking-wide'>
                  {group.category}
                </div>
                {group.commands.map((cmd) => {
                  flatIndex++;
                  const currentIndex = flatIndex;
                  const isSelected = currentIndex === selectedIndex;

                  return (
                    <div
                      key={cmd.id}
                      data-index={currentIndex}
                      className={`flex items-center gap-10px px-10px py-8px rounded-6px cursor-pointer transition-colors ${
                        isSelected ? 'bg-fill-2' : 'hover:bg-fill-1'
                      }`}
                      onClick={() => {
                        cmd.action();
                        onClose();
                      }}
                      onMouseEnter={() => setSelectedIndex(currentIndex)}
                    >
                      <span className='flex-shrink-0 text-t-secondary'>{cmd.icon}</span>
                      <div className='flex-1 min-w-0'>
                        <div className='text-14px font-medium text-t-primary truncate'>{cmd.label}</div>
                        {cmd.description && <div className='text-12px text-t-tertiary truncate'>{cmd.description}</div>}
                      </div>
                      {isSelected && <span className='text-12px text-t-tertiary'>↵</span>}
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className='flex items-center gap-16px mt-12px pt-12px border-t border-[var(--color-border-2)] text-12px text-t-tertiary'>
          <span>
            <kbd className='px-4px py-1px bg-fill-2 rounded-4px border border-[var(--color-border-2)]'>↑↓</kbd>{' '}
            {t('common.commandPalette.navigate')}
          </span>
          <span>
            <kbd className='px-4px py-1px bg-fill-2 rounded-4px border border-[var(--color-border-2)]'>↵</kbd>{' '}
            {t('common.commandPalette.select')}
          </span>
          <span>
            <kbd className='px-4px py-1px bg-fill-2 rounded-4px border border-[var(--color-border-2)]'>Esc</kbd>{' '}
            {t('common.commandPalette.close')}
          </span>
        </div>
      </div>
    </Modal>
  );
};

export default CommandPalette;
