/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type {
  SelectiveShareCompareResult,
  SelectiveShareImportResult,
  SelectiveShareRollbackResult,
  SelectiveShareSelectionInput,
} from './types';

/**
 * Renderer-side access to the `rule_history` selective-sharing actions. Every
 * call runs the production executor in the main process (Root CEO authority via
 * `org:executeStateTool`); failures reject with an Error carrying the executor
 * message.
 */

export async function compareSelectiveShare(memberId: string): Promise<SelectiveShareCompareResult> {
  return (await ipcBridge.org.executeStateTool('rule_history', {
    action: 'compare',
    member_id: memberId,
  })) as SelectiveShareCompareResult;
}

export async function importSelectiveShare(
  memberId: string,
  selection: SelectiveShareSelectionInput
): Promise<SelectiveShareImportResult> {
  return (await ipcBridge.org.executeStateTool('rule_history', {
    action: 'import',
    member_id: memberId,
    select_rule: selection.selectRule,
    select_skills: selection.selectSkills,
    acknowledge_local_edits: selection.acknowledgeLocalEdits,
  })) as SelectiveShareImportResult;
}

export async function rollbackSelectiveShareImport(
  memberId: string,
  importId?: string
): Promise<SelectiveShareRollbackResult> {
  return (await ipcBridge.org.executeStateTool('rule_history', {
    action: 'rollback_import',
    member_id: memberId,
    ...(importId ? { import_id: importId } : {}),
  })) as SelectiveShareRollbackResult;
}
