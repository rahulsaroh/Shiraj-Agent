/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Input, Tooltip } from '@arco-design/web-react';
import { Search } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { SiderTooltipProps } from '@renderer/utils/ui/siderTooltip';

import classNames from 'classnames';
import styles from './Sider.module.css';

type SiderSearchInputProps = {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  siderTooltipProps: SiderTooltipProps;
};

export const SiderSearchInput: React.FC<SiderSearchInputProps> = ({
  value,
  onChange,
  placeholder,
  siderTooltipProps,
}) => {
  const { t } = useTranslation();

  return (
    <Tooltip
      {...siderTooltipProps}
      content={t('team.organization.searchPlaceholder', { defaultValue: 'Search departments, teams, projects...' })}
      position='top'
    >
      <Input
        allowClear
        size='small'
        className={classNames('w-full !h-30px !min-h-30px text-xs', styles.searchField)}
        placeholder={
          placeholder ??
          t('team.organization.searchPlaceholder', { defaultValue: 'Search departments, teams, projects...' })
        }
        value={value}
        onChange={(val) => onChange(val)}
        prefix={
          <Search
            size={13}
            theme='outline'
            fill='currentColor'
            className='text-t-tertiary shrink-0'
            style={{ lineHeight: 0 }}
          />
        }
      />
    </Tooltip>
  );
};

export default React.memo(SiderSearchInput);
