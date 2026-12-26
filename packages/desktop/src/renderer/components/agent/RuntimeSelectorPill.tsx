/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button } from '@arco-design/web-react';
import React from 'react';
import MarqueePillLabel from './MarqueePillLabel';

type RuntimeSelectorPillProps = Omit<
  React.ComponentPropsWithoutRef<typeof Button>,
  'children' | 'loading' | 'className' | 'disabled' | 'onClick' | 'shape' | 'size' | 'style'
> & {
  testId?: string;
  className: string;
  label?: string;
  narrowLabel?: string;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  loading?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  style?: React.CSSProperties;
};

export const RuntimeSelectorLoadingIndicator: React.FC = () => (
  <span
    data-testid='runtime-selector-loading-indicator'
    className='flex h-14px w-14px shrink-0 items-center justify-center leading-none text-t-secondary'
    aria-hidden='true'
  >
    <span
      data-testid='runtime-selector-loading-spinner'
      className='block h-12px w-12px animate-spin rounded-full'
      style={{
        border: '1.5px solid currentColor',
        borderRightColor: 'transparent',
      }}
    />
  </span>
);

const RuntimeSelectorPill = React.forwardRef<React.ElementRef<typeof Button>, RuntimeSelectorPillProps>(
  (
    {
      testId,
      className,
      label,
      narrowLabel,
      leading,
      trailing,
      loading = false,
      disabled = false,
      onClick,
      style,
      ...buttonProps
    },
    ref
  ) => (
    <Button
      {...buttonProps}
      ref={ref}
      data-testid={testId}
      className={className}
      shape='round'
      size='small'
      disabled={disabled}
      onClick={onClick}
      style={style}
    >
      <span className='flex items-center gap-6px min-w-0 leading-none'>
        {leading}
        {label && (
          <span className='sendbox-pill-label inline-flex min-w-0'>
            {narrowLabel ? (
              <>
                <span className='sendbox-full-label inline-flex min-w-0'>
                  <MarqueePillLabel>{label}</MarqueePillLabel>
                </span>
                <span className='sendbox-narrow-label hidden min-w-0'>
                  <MarqueePillLabel>{narrowLabel}</MarqueePillLabel>
                </span>
              </>
            ) : (
              <MarqueePillLabel>{label}</MarqueePillLabel>
            )}
          </span>
        )}
        {loading ? <RuntimeSelectorLoadingIndicator /> : trailing}
      </span>
    </Button>
  )
);

RuntimeSelectorPill.displayName = 'RuntimeSelectorPill';

export default RuntimeSelectorPill;
