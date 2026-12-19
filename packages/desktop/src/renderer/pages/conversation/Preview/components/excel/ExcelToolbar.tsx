/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ExcelCellStyle, ExcelHorizontalAlign, ExcelNumberFormat } from '@/common/excelWorkspace';
import { Button, Dropdown, Menu, Tag, Tooltip } from '@arco-design/web-react';
import {
  AlignTextCenter,
  AlignTextLeft,
  AlignTextRight,
  AutoWidth,
  BackgroundColor,
  Eyes,
  FontSize,
  InsertTable,
  Plus,
  Redo,
  Save,
  TextBold,
  TextItalic,
  TextUnderline,
  Undo,
} from '@icon-park/react';
import React from 'react';
import { useTranslation } from 'react-i18next';
import styles from './ExcelWorkspace.module.css';

type ExcelToolbarProps = {
  activeStyle?: ExcelCellStyle;
  isDirty: boolean;
  isSaving: boolean;
  canUndo: boolean;
  canRedo: boolean;
  agentStatus: string | null;
  onUndo: () => void;
  onRedo: () => void;
  onToggleStyle: (patch: Partial<ExcelCellStyle>) => void;
  onSetAlign: (align: ExcelHorizontalAlign) => void;
  onSetNumberFormat: (fmt: ExcelNumberFormat) => void;
  onAutoFitColumns: () => void;
  onAddRow: () => void;
  onAddColumn: () => void;
  onSave: () => void;
  onSwitchToReadOnly?: () => void;
};

const BG_SWATCHES = [
  { label: 'None', value: '' },
  { label: 'Soft Yellow', value: '#fef9c3' },
  { label: 'Soft Green', value: '#dcfce7' },
  { label: 'Soft Blue', value: '#dbeafe' },
  { label: 'Soft Rose', value: '#ffe4e6' },
  { label: 'Soft Gray', value: '#e5e7eb' },
];

const TEXT_SWATCHES = [
  { label: 'Default', value: '' },
  { label: 'Dark Blue', value: '#1d4ed8' },
  { label: 'Green', value: '#15803d' },
  { label: 'Red', value: '#b91c1c' },
  { label: 'Amber', value: '#b45309' },
];

const ExcelToolbar: React.FC<ExcelToolbarProps> = ({
  activeStyle,
  isDirty,
  isSaving,
  canUndo,
  canRedo,
  agentStatus,
  onUndo,
  onRedo,
  onToggleStyle,
  onSetAlign,
  onSetNumberFormat,
  onAutoFitColumns,
  onAddRow,
  onAddColumn,
  onSave,
  onSwitchToReadOnly,
}) => {
  const { t } = useTranslation();

  const fillMenu = (
    <Menu onClickMenuItem={(key) => onToggleStyle({ bgColor: key === '__none__' ? undefined : key })}>
      {BG_SWATCHES.map((swatch) => (
        <Menu.Item key={swatch.value || '__none__'}>
          <span className='inline-flex items-center gap-8px'>
            <span className={styles.swatch} style={{ background: swatch.value || 'transparent' }} />
            <span>{swatch.label}</span>
          </span>
        </Menu.Item>
      ))}
    </Menu>
  );

  const textColorMenu = (
    <Menu onClickMenuItem={(key) => onToggleStyle({ textColor: key === '__none__' ? undefined : key })}>
      {TEXT_SWATCHES.map((swatch) => (
        <Menu.Item key={swatch.value || '__none__'}>
          <span className='inline-flex items-center gap-8px'>
            <span className={styles.swatch} style={{ background: swatch.value || 'currentColor' }} />
            <span>{swatch.label}</span>
          </span>
        </Menu.Item>
      ))}
    </Menu>
  );

  const formatMenu = (
    <Menu onClickMenuItem={(key) => onSetNumberFormat(key as ExcelNumberFormat)}>
      <Menu.Item key='general'>{t('preview.excelEditor.formatGeneral', { defaultValue: 'General' })}</Menu.Item>
      <Menu.Item key='number'>{t('preview.excelEditor.formatNumber', { defaultValue: 'Number (1,234.56)' })}</Menu.Item>
      <Menu.Item key='currency'>
        {t('preview.excelEditor.formatCurrency', { defaultValue: 'Currency ($1,234.56)' })}
      </Menu.Item>
      <Menu.Item key='percent'>{t('preview.excelEditor.formatPercent', { defaultValue: 'Percent (12.3%)' })}</Menu.Item>
    </Menu>
  );

  return (
    <div className={styles.toolbar}>
      <div className={styles.toolbarGroup}>
        <Tooltip content={t('preview.excelEditor.save', { defaultValue: 'Save (Ctrl+S)' })}>
          <Button
            size='mini'
            type={isDirty ? 'primary' : 'text'}
            loading={isSaving}
            icon={<Save theme='outline' size='14' />}
            onClick={onSave}
          >
            {t('preview.excelEditor.saveShort', { defaultValue: 'Save' })}
          </Button>
        </Tooltip>
        <Tooltip content={t('preview.excelEditor.undo', { defaultValue: 'Undo (Ctrl+Z)' })}>
          <Button
            size='mini'
            type='text'
            disabled={!canUndo}
            icon={<Undo theme='outline' size='14' />}
            onClick={onUndo}
          />
        </Tooltip>
        <Tooltip content={t('preview.excelEditor.redo', { defaultValue: 'Redo (Ctrl+Y)' })}>
          <Button
            size='mini'
            type='text'
            disabled={!canRedo}
            icon={<Redo theme='outline' size='14' />}
            onClick={onRedo}
          />
        </Tooltip>
      </div>

      <div className={styles.toolbarGroup}>
        <Tooltip content={t('preview.excelEditor.bold', { defaultValue: 'Bold' })}>
          <Button
            size='mini'
            type={activeStyle?.bold ? 'primary' : 'text'}
            icon={<TextBold theme='outline' size='14' />}
            onClick={() => onToggleStyle({ bold: !activeStyle?.bold })}
          />
        </Tooltip>
        <Tooltip content={t('preview.excelEditor.italic', { defaultValue: 'Italic' })}>
          <Button
            size='mini'
            type={activeStyle?.italic ? 'primary' : 'text'}
            icon={<TextItalic theme='outline' size='14' />}
            onClick={() => onToggleStyle({ italic: !activeStyle?.italic })}
          />
        </Tooltip>
        <Tooltip content={t('preview.excelEditor.underline', { defaultValue: 'Underline' })}>
          <Button
            size='mini'
            type={activeStyle?.underline ? 'primary' : 'text'}
            icon={<TextUnderline theme='outline' size='14' />}
            onClick={() => onToggleStyle({ underline: !activeStyle?.underline })}
          />
        </Tooltip>
        <Dropdown droplist={fillMenu} trigger='click'>
          <Tooltip content={t('preview.excelEditor.fillColor', { defaultValue: 'Fill color' })}>
            <Button size='mini' type='text' icon={<BackgroundColor theme='outline' size='14' />} />
          </Tooltip>
        </Dropdown>
        <Dropdown droplist={textColorMenu} trigger='click'>
          <Tooltip content={t('preview.excelEditor.textColor', { defaultValue: 'Text color' })}>
            <Button size='mini' type='text' icon={<FontSize theme='outline' size='14' />} />
          </Tooltip>
        </Dropdown>
      </div>

      <div className={styles.toolbarGroup}>
        <Tooltip content={t('preview.excelEditor.alignLeft', { defaultValue: 'Align left' })}>
          <Button
            size='mini'
            type={activeStyle?.align === 'left' ? 'primary' : 'text'}
            icon={<AlignTextLeft theme='outline' size='14' />}
            onClick={() => onSetAlign('left')}
          />
        </Tooltip>
        <Tooltip content={t('preview.excelEditor.alignCenter', { defaultValue: 'Align center' })}>
          <Button
            size='mini'
            type={activeStyle?.align === 'center' ? 'primary' : 'text'}
            icon={<AlignTextCenter theme='outline' size='14' />}
            onClick={() => onSetAlign('center')}
          />
        </Tooltip>
        <Tooltip content={t('preview.excelEditor.alignRight', { defaultValue: 'Align right' })}>
          <Button
            size='mini'
            type={activeStyle?.align === 'right' ? 'primary' : 'text'}
            icon={<AlignTextRight theme='outline' size='14' />}
            onClick={() => onSetAlign('right')}
          />
        </Tooltip>
        <Dropdown droplist={formatMenu} trigger='click'>
          <Button size='mini' type='text'>
            {activeStyle?.numberFormat === 'currency'
              ? '$'
              : activeStyle?.numberFormat === 'percent'
                ? '%'
                : activeStyle?.numberFormat === 'number'
                  ? '0.00'
                  : '123'}
          </Button>
        </Dropdown>
      </div>

      <div className={styles.toolbarGroup}>
        <Tooltip content={t('preview.excelEditor.autoFit', { defaultValue: 'Auto-fit column widths' })}>
          <Button size='mini' type='text' icon={<AutoWidth theme='outline' size='14' />} onClick={onAutoFitColumns} />
        </Tooltip>
        <Tooltip content={t('preview.excelEditor.addRow', { defaultValue: 'Add row' })}>
          <Button size='mini' type='text' icon={<Plus theme='outline' size='14' />} onClick={onAddRow}>
            {t('preview.excelEditor.rowShort', { defaultValue: 'Row' })}
          </Button>
        </Tooltip>
        <Tooltip content={t('preview.excelEditor.addColumn', { defaultValue: 'Add column' })}>
          <Button size='mini' type='text' icon={<InsertTable theme='outline' size='14' />} onClick={onAddColumn}>
            {t('preview.excelEditor.colShort', { defaultValue: 'Col' })}
          </Button>
        </Tooltip>
      </div>

      <div className='ml-auto flex items-center gap-6px'>
        {agentStatus && (
          <Tag color='arcoblue' size='small'>
            {agentStatus}
          </Tag>
        )}
        {onSwitchToReadOnly && (
          <Tooltip content={t('preview.excelEditor.switchToWatch', { defaultValue: 'Switch to Office Watch viewer' })}>
            <Button size='mini' type='text' icon={<Eyes theme='outline' size='14' />} onClick={onSwitchToReadOnly} />
          </Tooltip>
        )}
      </div>
    </div>
  );
};

export default ExcelToolbar;
