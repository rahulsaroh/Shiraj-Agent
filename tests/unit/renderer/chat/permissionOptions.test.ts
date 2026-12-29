/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  classifyAcpPermission,
  classifyLegacyPermission,
  getSafePermissionOptionId,
  type PermissionPanelOption,
} from '@renderer/pages/conversation/Messages/components/MessagePermission/permissionOptions';

const option = (id: string, disabled = false): PermissionPanelOption => ({
  id,
  value: id,
  label: id,
  testId: id,
  intent: classifyLegacyPermission(id),
  disabled,
});

describe('permission options', () => {
  it('only defaults to an enabled one-time grant', () => {
    const wider = [option('allow_task'), option('allow_always')];
    expect(getSafePermissionOptionId(wider)).toBeNull();
    expect(getSafePermissionOptionId([...wider, option('allow_once', true)])).toBeNull();
    expect(getSafePermissionOptionId([...wider, option('allow_once')])).toBe('allow_once');
  });

  it.each([
    ['allow_task', 'allow-task'],
    ['allow_for_turn', 'allow-task'],
    ['proceed_task', 'allow-task'],
    ['allow_for_task', 'allow-task'],
    ['allow-task', 'allow-task'],
    ['Allow for this task', 'allow-task'],
    ['Allow this turn', 'allow-task'],
    ['allow_once', 'allow-once'],
    ['allow_always', 'allow-always'],
    ['reject_once', 'reject-once'],
    ['reject_always', 'reject-always'],
    ['reject_task', 'neutral'],
    ['Do not allow for this task', 'neutral'],
    ['allow_task_always', 'neutral'],
  ])('classifies %s consistently across legacy and ACP', (value, intent) => {
    expect(classifyLegacyPermission(value)).toBe(intent);
    expect(classifyAcpPermission(value)).toBe(intent);
  });

  it.each([
    ['proceed_once', 'allow-once'],
    ['proceed_always', 'allow-always'],
    ['proceed_always_server', 'allow-always'],
    ['proceed_always_tool', 'allow-always'],
    ['cancel', 'reject-once'],
    ['deny', 'reject-once'],
  ])('preserves legacy %s', (value, intent) => {
    expect(classifyLegacyPermission(value)).toBe(intent);
    expect(classifyAcpPermission(value)).toBe('neutral');
  });
});
