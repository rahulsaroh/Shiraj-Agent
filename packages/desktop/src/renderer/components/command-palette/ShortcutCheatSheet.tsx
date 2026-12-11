/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Modal } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { isMacOS } from '@/renderer/utils/platform';

type ShortcutCheatSheetProps = {
  visible: boolean;
  onClose: () => void;
};

type ShortcutGroup = {
  category: string;
  shortcuts: Array<{
    keys: string[];
    label: string;
    description: string;
  }>;
};

export const ShortcutCheatSheet: React.FC<ShortcutCheatSheetProps> = ({ visible, onClose }) => {
  const { t } = useTranslation();
  const isMac = isMacOS();
  const modKey = isMac ? '⌘' : 'Ctrl';
  const shiftKey = 'Shift';

  const shortcutGroups: ShortcutGroup[] = [
    {
      category: t('common.commandPalette.shortcuts.categories.navigation'),
      shortcuts: [
        {
          keys: [modKey, 'K'],
          label: t('common.commandPalette.shortcuts.openCommandPalette'),
          description: t('common.commandPalette.shortcuts.openCommandPaletteDescription'),
        },
        {
          keys: [modKey, '/'],
          label: t('common.commandPalette.shortcuts.showShortcuts'),
          description: t('common.commandPalette.shortcuts.showShortcutsDescription'),
        },
        {
          keys: [modKey, '1'],
          label: t('common.commandPalette.shortcuts.goToTeams'),
          description: t('common.commandPalette.shortcuts.goToTeamsDescription'),
        },
        {
          keys: [modKey, '2'],
          label: t('common.commandPalette.shortcuts.goToProjects'),
          description: t('common.commandPalette.shortcuts.goToProjectsDescription'),
        },
        {
          keys: [modKey, '3'],
          label: t('common.commandPalette.shortcuts.goToConversations'),
          description: t('common.commandPalette.shortcuts.goToConversationsDescription'),
        },
        {
          keys: [modKey, '4'],
          label: t('common.commandPalette.shortcuts.goToOrganization'),
          description: t('common.commandPalette.shortcuts.goToOrganizationDescription'),
        },
        {
          keys: [modKey, '5'],
          label: t('common.commandPalette.shortcuts.goToApprovals'),
          description: t('common.commandPalette.shortcuts.goToApprovalsDescription'),
        },
      ],
    },
    {
      category: t('common.commandPalette.shortcuts.categories.chat'),
      shortcuts: [
        {
          keys: ['Enter'],
          label: t('common.commandPalette.shortcuts.sendMessage'),
          description: t('common.commandPalette.shortcuts.sendMessageDescription'),
        },
        {
          keys: [shiftKey, 'Enter'],
          label: t('common.commandPalette.shortcuts.newLine'),
          description: t('common.commandPalette.shortcuts.newLineDescription'),
        },
        {
          keys: ['/'],
          label: t('common.commandPalette.shortcuts.slashCommands'),
          description: t('common.commandPalette.shortcuts.slashCommandsDescription'),
        },
        {
          keys: ['@'],
          label: t('common.commandPalette.shortcuts.mentionFiles'),
          description: t('common.commandPalette.shortcuts.mentionFilesDescription'),
        },
      ],
    },
    {
      category: t('common.commandPalette.shortcuts.categories.organization'),
      shortcuts: [
        {
          keys: [modKey, 'B'],
          label: t('common.commandPalette.shortcuts.toggleSidebar'),
          description: t('common.commandPalette.shortcuts.toggleSidebarDescription'),
        },
        {
          keys: ['Esc'],
          label: t('common.commandPalette.shortcuts.closeDialog'),
          description: t('common.commandPalette.shortcuts.closeDialogDescription'),
        },
      ],
    },
  ];

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      onCancel={onClose}
      title={t('common.commandPalette.shortcuts.title')}
      footer={null}
      style={{ maxWidth: 640 }}
      unmountOnExit
    >
      <div className='shortcut-cheat-sheet'>
        {shortcutGroups.map((group) => (
          <div key={group.category} className='mb-24px last:mb-0'>
            <h3 className='text-14px font-semibold text-t-primary mb-12px'>{group.category}</h3>
            <div className='flex flex-col gap-8px'>
              {group.shortcuts.map((shortcut, idx) => (
                <div key={idx} className='flex items-center justify-between px-12px py-8px bg-fill-1 rounded-8px'>
                  <div className='flex-1'>
                    <div className='text-13px font-medium text-t-primary'>{shortcut.label}</div>
                    <div className='text-12px text-t-tertiary'>{shortcut.description}</div>
                  </div>
                  <div className='flex items-center gap-4px flex-shrink-0 ml-16px'>
                    {shortcut.keys.map((key, keyIdx) => (
                      <React.Fragment key={keyIdx}>
                        {keyIdx > 0 && <span className='text-t-tertiary text-11px'>+</span>}
                        <kbd className='px-6px py-2px bg-[var(--color-bg-2)] border border-[var(--color-border-2)] rounded-4px text-12px font-mono text-t-primary min-w-24px text-center'>
                          {key}
                        </kbd>
                      </React.Fragment>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
};

export default ShortcutCheatSheet;
