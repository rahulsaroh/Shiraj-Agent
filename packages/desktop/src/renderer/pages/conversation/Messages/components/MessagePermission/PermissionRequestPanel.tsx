/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Card, Typography } from '@arco-design/web-react';
import { Attention, CheckOne } from '@icon-park/react';
import classNames from 'classnames';
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { redactToolArguments } from './redactToolArguments';
import styles from './PermissionRequestPanel.module.css';
import {
  getPermissionOptionsIdentity,
  type PermissionOperationKind,
  type PermissionPanelOption,
} from './permissionOptions';

const { Text } = Typography;

type PermissionRequestPanelProps = {
  requestKey: string;
  testIdPrefix: 'message-permission' | 'message-acp-permission';
  title: string;
  description?: string;
  operationKind: PermissionOperationKind;
  detail?: string;
  toolArgs?: unknown;
  options: PermissionPanelOption[];
  onConfirm: (optionValue: string) => Promise<void>;
};

const ToolArguments = ({ args }: { args: unknown }) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  if (args == null || (typeof args === 'string' && !args.trim())) return null;
  if (typeof args === 'object' && !Object.keys(args).some((key) => key !== 'description')) return null;
  const preview = expanded ? redactToolArguments(args) : '';
  return (
    <div>
      <Button
        size='small'
        type='text'
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? t('messages.hideToolArguments') : t('messages.showToolArguments')}
      </Button>
      <div id={id} hidden={!expanded} className='max-h-240px overflow-auto'>
        {expanded && (
          <Typography.Paragraph copyable={{ text: preview }}>
            <code className={styles.detail} dir='auto'>
              {preview}
            </code>
          </Typography.Paragraph>
        )}
      </div>
    </div>
  );
};

export const PermissionRequestPanel: React.FC<PermissionRequestPanelProps> = ({
  requestKey,
  testIdPrefix,
  title,
  description,
  operationKind,
  detail,
  toolArgs,
  options,
  onConfirm,
}) => {
  const { t } = useTranslation();
  const optionsIdentity = getPermissionOptionsIdentity(options);
  const [isResponding, setIsResponding] = useState(false);
  const [hasResponded, setHasResponded] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const respondingRef = useRef(false);
  const requestEpochRef = useRef(0);
  const optionsEpochRef = useRef(0);
  const optionsLabelId = useId();

  useEffect(() => {
    requestEpochRef.current += 1;
    respondingRef.current = false;
    setIsResponding(false);
    setHasResponded(false);
    setHasError(false);
    setSubmittingId(null);
  }, [requestKey]);

  useEffect(() => {
    optionsEpochRef.current += 1;
    setHasError(false);
    setHasResponded(false);
  }, [optionsIdentity]);

  // Every option submits on a single click (allow/reject, once or always,
  // plus neutral) — there is no separate confirm step. The in-flight guard
  // (respondingRef) drops double-clicks and clicks during submission, and the
  // request/option epoch guards ignore results that resolve after the request
  // or the option set has changed underneath us.
  const submitOption = useCallback(
    async (option: PermissionPanelOption) => {
      if (respondingRef.current || hasResponded || option.disabled) return;

      const requestEpoch = requestEpochRef.current;
      const optionsEpoch = optionsEpochRef.current;
      respondingRef.current = true;
      setIsResponding(true);
      setSubmittingId(option.id);
      setHasError(false);

      try {
        await onConfirm(option.value);
        if (requestEpochRef.current === requestEpoch && optionsEpochRef.current === optionsEpoch) {
          setHasResponded(true);
        }
      } catch {
        if (requestEpochRef.current === requestEpoch && optionsEpochRef.current === optionsEpoch) {
          setHasError(true);
        }
      } finally {
        if (requestEpochRef.current === requestEpoch) {
          respondingRef.current = false;
          setIsResponding(false);
          setSubmittingId(null);
        }
      }
    },
    [hasResponded, onConfirm]
  );

  return (
    <Card className={styles.card} bordered={false} data-testid={`${testIdPrefix}-card`}>
      <div className={styles.panel} aria-busy={isResponding}>
        <div className={styles.heading}>
          <div className={styles.titleRow}>
            <Text className={styles.title}>{title}</Text>
            <Text className={styles.operationBadge}>{operationKind}</Text>
          </div>
          {description && <Text className={styles.description}>{description}</Text>}
        </div>

        {detail && (
          <div className={styles.detailBlock}>
            <Text className={styles.detailLabel}>{t('messages.command')}</Text>
            <code className={styles.detail} dir='auto'>
              {detail}
            </code>
          </div>
        )}

        <ToolArguments key={requestKey} args={toolArgs} />

        {!hasResponded && (
          <>
            <fieldset className={styles.optionsFieldset} disabled={isResponding}>
              <legend id={optionsLabelId} className={styles.optionsLegend}>
                {t('messages.chooseAction')}
              </legend>
              {options.length > 0 ? (
                <div
                  className={styles.optionsGroup}
                  role='group'
                  aria-labelledby={optionsLabelId}
                  data-testid={`${testIdPrefix}-options`}
                >
                  {options.map((option) => (
                    <Button
                      key={option.id}
                      className={styles.optionButton}
                      data-testid={option.testId}
                      data-disabled={Boolean(option.disabled || isResponding)}
                      disabled={option.disabled || isResponding}
                      loading={submittingId === option.id}
                      onClick={() => void submitOption(option)}
                    >
                      <span className={styles.optionLabel}>{option.label}</span>
                    </Button>
                  ))}
                </div>
              ) : (
                <Text className={styles.emptyState}>{t('messages.noOptionsAvailable')}</Text>
              )}
            </fieldset>

            {hasError && (
              <div
                className={classNames(styles.feedback, styles.error)}
                role='alert'
                aria-live='assertive'
                data-testid={`${testIdPrefix}-error`}
              >
                <Attention theme='outline' size='16' aria-hidden='true' />
                <span>{t('messages.permissionResponseFailed')}</span>
              </div>
            )}
          </>
        )}

        {hasResponded && (
          <div
            className={classNames(styles.feedback, styles.success)}
            role='status'
            aria-live='polite'
            data-testid={`${testIdPrefix}-status`}
          >
            <CheckOne theme='outline' size='16' aria-hidden='true' />
            <span>{t('messages.responseSentSuccessfully')}</span>
          </div>
        )}
      </div>
    </Card>
  );
};
