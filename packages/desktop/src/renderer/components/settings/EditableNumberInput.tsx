/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { InputNumber } from '@arco-design/web-react';
import type { InputNumberProps, InputNumberValueChangeReason } from '@arco-design/web-react/es/InputNumber/interface';
import type { RefInputType } from '@arco-design/web-react/es/Input/interface';
import React, { useCallback, useEffect, useRef, useState } from 'react';

export type EditableNumberInputProps = Omit<InputNumberProps, 'value' | 'defaultValue' | 'onChange'> & {
  /** Committed numeric value. Pass `undefined` or `null` for an empty field. */
  value?: number | null;
  /** Called when a validated value is committed (on blur, Enter, or stepper increment/decrement). */
  onChange?: (value: number | undefined) => void;
  /** Whether clearing the input commits `undefined` instead of reverting to the last committed value. Defaults to `true`. */
  allowEmpty?: boolean;
  /** Whether `0` (and values rounding to `0`) is valid; when `false`, values `<= 0` clear (if `allowEmpty`) or clamp to `min`. Defaults to `true`. */
  allowZero?: boolean;
};

type SyncState = {
  key: number;
  seed: number | undefined;
};

const toSeed = (value: number | null | undefined): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const roundToPrecision = (value: number, precision: number | undefined): number => {
  if (typeof precision !== 'number' || !Number.isFinite(precision) || precision < 0) {
    return value;
  }
  if (precision === 0) {
    return Math.round(value);
  }
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor;
};

/**
 * Wrapper around Arco `InputNumber` that keeps the underlying input uncontrolled while
 * the user is typing, then validates and commits on blur, Enter, or stepper button clicks.
 *
 * Arco's `InputNumber` disables its internal `isUserTyping` buffer whenever a `value` prop
 * is passed, immediately reformatting/clamping every keystroke (breaking decimal typing,
 * multi-digit numbers when `precision` or `min` is set, and clearing/retyping).
 */
export const EditableNumberInput: React.FC<EditableNumberInputProps> = ({
  value,
  onChange,
  allowEmpty = true,
  allowZero = true,
  min,
  max,
  step,
  precision,
  onBlur,
  onKeyDown,
  ...rest
}) => {
  const externalValue = toSeed(value);
  const inputRef = useRef<RefInputType>(null);
  const lastCommittedRef = useRef<number | undefined>(externalValue);
  const restoreFocusRef = useRef(false);
  const [syncState, setSyncState] = useState<SyncState>(() => ({
    key: 0,
    seed: externalValue,
  }));

  // Sync only when the parent updates `value` externally (e.g., reset defaults or switching records).
  useEffect(() => {
    if (!Object.is(externalValue, lastCommittedRef.current)) {
      lastCommittedRef.current = externalValue;
      setSyncState((prev) => ({ key: prev.key + 1, seed: externalValue }));
    }
  }, [externalValue]);

  useEffect(() => {
    if (restoreFocusRef.current) {
      restoreFocusRef.current = false;
      inputRef.current?.focus();
    }
  }, [syncState.key]);

  const normalizeNumber = useCallback(
    (rawNumber: number): number | undefined => {
      if (!Number.isFinite(rawNumber)) {
        return lastCommittedRef.current;
      }
      if (!allowZero && rawNumber <= 0) {
        if (allowEmpty) {
          return undefined;
        }
        return typeof min === 'number' && Number.isFinite(min) && min > 0 ? min : 1;
      }
      let next = rawNumber;
      if (typeof min === 'number' && Number.isFinite(min) && next < min) {
        next = min;
      }
      if (typeof max === 'number' && Number.isFinite(max) && next > max) {
        next = max;
      }
      next = roundToPrecision(next, precision);
      if (!allowZero && next <= 0) {
        if (allowEmpty) {
          return undefined;
        }
        return typeof min === 'number' && Number.isFinite(min) && min > 0 ? min : 1;
      }
      return next;
    },
    [allowEmpty, allowZero, max, min, precision]
  );

  const commitValue = useCallback(
    (next: number | undefined, shouldResyncDisplay: boolean) => {
      const changed = !Object.is(next, lastCommittedRef.current);
      lastCommittedRef.current = next;
      if (shouldResyncDisplay) {
        setSyncState((prev) => ({ key: prev.key + 1, seed: next }));
      }
      if (changed) {
        onChange?.(next);
      }
    },
    [onChange]
  );

  const commitFromRawText = useCallback(
    (rawText: string) => {
      const cleaned = rawText.trim().replace(/。/g, '.').replace(/,/g, '');
      if (cleaned === '') {
        if (allowEmpty) {
          commitValue(undefined, false);
        } else {
          // Empty is not allowed: restore the last committed value visually.
          commitValue(lastCommittedRef.current, true);
        }
        return;
      }

      const parsed = Number(cleaned);
      if (!Number.isFinite(parsed)) {
        commitValue(lastCommittedRef.current, true);
        return;
      }

      const normalized = normalizeNumber(parsed);
      const displayDiffers = normalized === undefined || normalized !== parsed;
      commitValue(normalized, displayDiffers);
    },
    [allowEmpty, commitValue, normalizeNumber]
  );

  const handleInnerChange = useCallback(
    (val: number | undefined, reason?: InputNumberValueChangeReason) => {
      // Commit immediately for stepper clicks / arrow keys without remounting (preserves focus & hold-repeat).
      if (reason === 'increase' || reason === 'decrease') {
        if (typeof val === 'number' && Number.isFinite(val)) {
          // When stepping up from empty with `min={0}` and `allowZero={false}`, Arco initializes to `0`;
          // advance directly to the first valid positive value instead of showing a stale `0.00`.
          const next =
            reason === 'increase' && !allowZero && val <= 0
              ? normalizeNumber(
                  typeof min === 'number' && Number.isFinite(min) && min > 0
                    ? min
                    : typeof step === 'number' && Number.isFinite(step) && step > 0
                      ? step
                      : 1
                )
              : normalizeNumber(val);
          const shouldResync = !Object.is(next, val);
          if (shouldResync) {
            restoreFocusRef.current = true;
          }
          commitValue(next, shouldResync);
          return;
        }
        commitValue(undefined, false);
      }
    },
    [allowZero, commitValue, min, normalizeNumber, step]
  );

  const handleBlur = useCallback(
    (e: React.FocusEvent<HTMLInputElement>) => {
      const rawText = e.target?.value ?? inputRef.current?.dom?.value ?? '';
      commitFromRawText(rawText);
      onBlur?.(e);
    },
    [commitFromRawText, onBlur]
  );

  const handleKeyDown = useCallback(
    (e: Event) => {
      const keyEvent = e as unknown as React.KeyboardEvent<HTMLInputElement>;
      if (keyEvent.key === 'Enter') {
        const rawText = keyEvent.currentTarget?.value ?? inputRef.current?.dom?.value ?? '';
        commitFromRawText(rawText);
      }
      onKeyDown?.(e);
    },
    [commitFromRawText, onKeyDown]
  );

  return (
    <InputNumber
      {...rest}
      key={syncState.key}
      ref={inputRef}
      defaultValue={syncState.seed}
      min={min}
      max={max}
      step={step}
      precision={precision}
      onChange={handleInnerChange}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    />
  );
};
