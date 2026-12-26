/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Divider, Modal, Radio, Switch, Tag } from '@arco-design/web-react';
import { ArrowDown, ArrowUp, Refresh, Undo } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import {
  getLifeWidgetDefaultTitle,
  type LifeLayoutConfig,
  type LifeLayoutPresetId,
  type LifeWidgetSpan,
} from '@/common/lifeos/lifeLayoutRules';
import type { OrgCardLayoutCommand } from '@/common/lifeos/cardCommandProtocol';

type LifeWidgetCatalogModalProps = {
  visible: boolean;
  layout: LifeLayoutConfig;
  canUndo: boolean;
  onClose: () => void;
  onApplyCommand: (command: OrgCardLayoutCommand) => void;
  onUndo: () => void;
};

const PRESETS: Array<{ id: LifeLayoutPresetId; labelKey: string; defaultLabel: string }> = [
  { id: 'default', labelKey: 'ecosystem.lifeCard.presetDefault', defaultLabel: 'Default Balanced' },
  { id: 'morning_focus', labelKey: 'ecosystem.lifeCard.presetMorning', defaultLabel: 'Morning Focus' },
  { id: 'creator_studio', labelKey: 'ecosystem.lifeCard.presetCreator', defaultLabel: 'Creator Studio' },
  { id: 'executive_org', labelKey: 'ecosystem.lifeCard.presetExecutive', defaultLabel: 'Executive Org' },
];

export const LifeWidgetCatalogModal: React.FC<LifeWidgetCatalogModalProps> = ({
  visible,
  layout,
  canUndo,
  onClose,
  onApplyCommand,
  onUndo,
}) => {
  const { t } = useTranslation();

  return (
    <Modal
      visible={visible}
      title={t('ecosystem.lifeCard.customizeTitle', { defaultValue: 'Customize Life Layout' })}
      onCancel={onClose}
      footer={
        <div className='flex items-center justify-between gap-8px'>
          <div className='flex items-center gap-6px'>
            <Button size='small' type='outline' icon={<Undo size={13} />} disabled={!canUndo} onClick={onUndo}>
              {t('org.dockedChat.undoAction', { defaultValue: 'Undo' })}
            </Button>
            <Button
              size='small'
              type='outline'
              icon={<Refresh size={13} />}
              onClick={() => onApplyCommand({ op: 'reset' })}
            >
              {t('ecosystem.lifeCard.resetDefault', { defaultValue: 'Reset to default' })}
            </Button>
          </div>
          <Button size='small' type='primary' onClick={onClose}>
            {t('common.done', { defaultValue: 'Done' })}
          </Button>
        </div>
      }
      style={{ width: 560, maxWidth: '94vw' }}
    >
      <div className='flex flex-col gap-12px'>
        {/* Presets */}
        <div className='flex flex-col gap-6px'>
          <span className='text-xs font-semibold text-t-primary'>
            {t('ecosystem.lifeCard.presetsHeading', { defaultValue: 'Quick Presets' })}
          </span>
          <div className='flex flex-wrap gap-6px'>
            {PRESETS.map((preset) => (
              <Button
                key={preset.id}
                size='mini'
                type='secondary'
                onClick={() => onApplyCommand({ op: 'apply_preset', preset: preset.id })}
              >
                {t(preset.labelKey, { defaultValue: preset.defaultLabel })}
              </Button>
            ))}
          </div>
        </div>

        <div className='flex items-center justify-between px-10px py-8px rounded-8px bg-2 border border-b-light'>
          <span className='text-xs font-medium text-t-primary'>
            {t('ecosystem.lifeCard.showSummaryStrip', { defaultValue: 'Show KPI summary strip' })}
          </span>
          <Switch
            size='small'
            checked={layout.summaryStripVisible}
            onChange={(checked) => onApplyCommand({ op: 'toggle_summary_strip', visible: checked })}
          />
        </div>

        <Divider style={{ margin: '4px 0' }} />

        {/* Ordered Widget List */}
        <div className='flex flex-col gap-6px max-h-340px overflow-y-auto pr-4px'>
          {layout.widgets.map((widget, index) => (
            <div
              key={widget.id}
              className='flex items-center justify-between gap-8px px-10px py-8px rounded-8px bg-2 border border-b-light'
            >
              <div className='flex items-center gap-8px min-w-0'>
                <Switch
                  size='small'
                  checked={widget.visible}
                  aria-label={getLifeWidgetDefaultTitle(widget.id)}
                  onChange={(checked) =>
                    onApplyCommand({ op: 'set_visibility', widgetId: widget.id, visible: checked })
                  }
                />
                <span className='text-xs font-medium text-t-primary truncate'>
                  {getLifeWidgetDefaultTitle(widget.id)}
                </span>
                {!widget.visible && (
                  <Tag size='small' bordered={false}>
                    {t('ecosystem.lifeCard.hiddenBadge', { defaultValue: 'Hidden' })}
                  </Tag>
                )}
              </div>

              <div className='flex items-center gap-4px shrink-0'>
                <Radio.Group
                  type='button'
                  size='mini'
                  value={widget.span}
                  onChange={(val) =>
                    onApplyCommand({ op: 'set_span', widgetId: widget.id, span: val as LifeWidgetSpan })
                  }
                >
                  <Radio value='half'>{t('ecosystem.lifeCard.spanHalf', { defaultValue: '1/2' })}</Radio>
                  <Radio value='full'>{t('ecosystem.lifeCard.spanFull', { defaultValue: 'Full' })}</Radio>
                </Radio.Group>
                <Button
                  type='text'
                  size='mini'
                  disabled={index === 0}
                  icon={<ArrowUp size={12} />}
                  aria-label={t('ecosystem.lifeCard.moveUp', { defaultValue: 'Move up' })}
                  onClick={() => onApplyCommand({ op: 'move_to_index', widgetId: widget.id, index: index - 1 })}
                />
                <Button
                  type='text'
                  size='mini'
                  disabled={index === layout.widgets.length - 1}
                  icon={<ArrowDown size={12} />}
                  aria-label={t('ecosystem.lifeCard.moveDown', { defaultValue: 'Move down' })}
                  onClick={() => onApplyCommand({ op: 'move_to_index', widgetId: widget.id, index: index + 1 })}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
};
