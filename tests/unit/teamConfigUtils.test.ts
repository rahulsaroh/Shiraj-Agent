/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { draftTeamProposal } from '@/renderer/components/TeamConfigModal/teamConfigUtils';
import { describe, expect, it } from 'vitest';
import {
  ALL_CLIS_SCOPE,
  applyMemberConfigToSameCli,
  applyModeToScope,
  applyModelToScope,
  buildCliGroups,
  buildInitialDrafts,
  computeTeamConfigChanges,
  formatBackendLabel,
  getScopeModeOptions,
  getScopeModelOptions,
  type TeamConfigMemberEntry,
} from '@/renderer/components/TeamConfigModal';

const createMembers = (): TeamConfigMemberEntry[] => [
  {
    id: 'slot-1',
    name: 'Lead Claude',
    isLeader: true,
    backendKey: 'claude',
    backendLabel: 'Claude Code',
    models: [
      { value: 'claude-sonnet-4-5', modelId: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
      { value: 'claude-opus-4', modelId: 'claude-opus-4', label: 'Claude Opus 4' },
    ],
    currentModel: 'claude-sonnet-4-5',
    modelOptionId: 'model',
    modes: [
      { value: 'default', label: 'Default' },
      { value: 'auto_edit', label: 'Auto Edit' },
      { value: 'yolo', label: 'YOLO' },
    ],
    currentMode: 'default',
    modeOptionId: 'mode',
  },
  {
    id: 'slot-2',
    name: 'Frontend Claude',
    isLeader: false,
    backendKey: 'claude',
    backendLabel: 'Claude Code',
    models: [
      { value: 'claude-sonnet-4-5', modelId: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
      { value: 'claude-opus-4', modelId: 'claude-opus-4', label: 'Claude Opus 4' },
    ],
    currentModel: 'claude-sonnet-4-5',
    modelOptionId: 'model',
    modes: [
      { value: 'default', label: 'Default' },
      { value: 'auto_edit', label: 'Auto Edit' },
      { value: 'yolo', label: 'YOLO' },
    ],
    currentMode: 'default',
    modeOptionId: 'mode',
  },
  {
    id: 'slot-3',
    name: 'Backend Codex',
    isLeader: false,
    backendKey: 'codex',
    backendLabel: 'Codex',
    models: [
      { value: 'gpt-5-codex', modelId: 'gpt-5-codex', label: 'GPT-5 Codex' },
      { value: 'o4-mini', modelId: 'o4-mini', label: 'o4-mini' },
    ],
    currentModel: 'gpt-5-codex',
    modelOptionId: 'model',
    modes: [
      { value: 'default', label: 'Default' },
      { value: 'yolo', label: 'YOLO' },
    ],
    currentMode: 'default',
    modeOptionId: 'mode',
  },
  {
    id: 'slot-4',
    name: 'Starting Claude',
    isLeader: false,
    backendKey: 'claude',
    backendLabel: 'Claude Code',
    models: [
      { value: 'claude-sonnet-4-5', modelId: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
      { value: 'claude-opus-4', modelId: 'claude-opus-4', label: 'Claude Opus 4' },
    ],
    currentModel: 'claude-sonnet-4-5',
    modes: [
      { value: 'default', label: 'Default' },
      { value: 'yolo', label: 'YOLO' },
    ],
    currentMode: 'default',
    disabled: true,
    disabledReason: 'Starting',
  },
];

describe('formatBackendLabel', () => {
  it('formats known CLI backends into readable labels', () => {
    expect(formatBackendLabel('claude')).toBe('Claude Code');
    expect(formatBackendLabel('aionrs')).toBe('AionRS');
    expect(formatBackendLabel('codex')).toBe('Codex');
  });

  it('handles empty or unknown backend names gracefully', () => {
    expect(formatBackendLabel(undefined)).toBe('Default');
    expect(formatBackendLabel('')).toBe('Default');
    expect(formatBackendLabel('customcli')).toBe('Customcli');
  });
});

describe('buildCliGroups', () => {
  it('groups teammates by backendKey with total and editable counts', () => {
    const groups = buildCliGroups(createMembers());
    expect(groups).toHaveLength(2);
    expect(groups[0]).toEqual({
      backendKey: 'claude',
      backendLabel: 'Claude Code',
      memberIds: ['slot-1', 'slot-2', 'slot-4'],
      editableCount: 2,
      count: 3,
    });
    expect(groups[1]).toEqual({
      backendKey: 'codex',
      backendLabel: 'Codex',
      memberIds: ['slot-3'],
      editableCount: 1,
      count: 1,
    });
  });

  it('returns an empty list when there are no members', () => {
    expect(buildCliGroups([])).toEqual([]);
  });
});

describe('getScopeModelOptions and getScopeModeOptions', () => {
  it('annotates model options with compatible teammate counts across all CLIs', () => {
    const options = getScopeModelOptions(createMembers(), ALL_CLIS_SCOPE);
    const opus = options.find((o) => o.value === 'claude-opus-4');
    const codex = options.find((o) => o.value === 'gpt-5-codex');
    expect(opus?.matchingCount).toBe(2);
    expect(opus?.totalInScope).toBe(3);
    expect(codex?.matchingCount).toBe(1);
  });

  it('filters options to a single CLI when scoped', () => {
    const options = getScopeModelOptions(createMembers(), 'codex');
    expect(options.map((o) => o.value)).toEqual(['gpt-5-codex', 'o4-mini']);
  });

  it('computes shared permission modes across CLIs and excludes disabled members', () => {
    const modes = getScopeModeOptions(createMembers(), ALL_CLIS_SCOPE);
    const yolo = modes.find((m) => m.value === 'yolo');
    const autoEdit = modes.find((m) => m.value === 'auto_edit');
    expect(yolo?.matchingCount).toBe(3);
    expect(autoEdit?.matchingCount).toBe(2);
  });

  it('returns empty options when scope matches no editable members', () => {
    expect(getScopeModelOptions(createMembers(), 'nonexistent')).toEqual([]);
    expect(getScopeModeOptions(createMembers(), 'nonexistent')).toEqual([]);
  });
});

describe('applyModelToScope and applyModeToScope', () => {
  it('assigns a model only to editable teammates supporting that model', () => {
    const members = createMembers();
    const initial = buildInitialDrafts(members);
    const { nextDrafts, updatedCount } = applyModelToScope(members, initial, 'claude', 'claude-opus-4');

    expect(updatedCount).toBe(2);
    expect(nextDrafts['slot-1'].model).toBe('claude-opus-4');
    expect(nextDrafts['slot-2'].model).toBe('claude-opus-4');
    expect(nextDrafts['slot-3'].model).toBe('gpt-5-codex');
    expect(nextDrafts['slot-4'].model).toBe('claude-sonnet-4-5');
  });

  it('ignores empty model or unsupported model values without mutating drafts', () => {
    const members = createMembers();
    const initial = buildInitialDrafts(members);
    expect(applyModelToScope(members, initial, ALL_CLIS_SCOPE, '').updatedCount).toBe(0);
    expect(applyModelToScope(members, initial, 'codex', 'claude-opus-4').updatedCount).toBe(0);
  });

  it('assigns a permission mode across all compatible CLIs while skipping unsupported ones', () => {
    const members = createMembers();
    const initial = buildInitialDrafts(members);
    const { nextDrafts, updatedCount } = applyModeToScope(members, initial, ALL_CLIS_SCOPE, 'auto_edit');

    expect(updatedCount).toBe(2);
    expect(nextDrafts['slot-1'].mode).toBe('auto_edit');
    expect(nextDrafts['slot-2'].mode).toBe('auto_edit');
    expect(nextDrafts['slot-3'].mode).toBe('default');
  });

  it('returns zero updates when mode value is empty', () => {
    const members = createMembers();
    const initial = buildInitialDrafts(members);
    expect(applyModeToScope(members, initial, ALL_CLIS_SCOPE, '').updatedCount).toBe(0);
  });
});

describe('applyMemberConfigToSameCli', () => {
  it('copies a teammate model and permission to all other editable teammates with the same CLI', () => {
    const members = createMembers();
    const drafts = buildInitialDrafts(members);
    drafts['slot-1'] = { model: 'claude-opus-4', mode: 'yolo' };

    const { nextDrafts, updatedCount } = applyMemberConfigToSameCli(members, drafts, 'slot-1');

    expect(updatedCount).toBe(1);
    expect(nextDrafts['slot-2']).toEqual({ cli: 'claude', model: 'claude-opus-4', mode: 'yolo' });
    expect(nextDrafts['slot-3']).toEqual({ cli: 'codex', model: 'gpt-5-codex', mode: 'default' });
    expect(nextDrafts['slot-4']).toEqual({ cli: 'claude', model: 'claude-sonnet-4-5', mode: 'default' });
  });

  it('returns zero updates when source member does not exist', () => {
    const members = createMembers();
    const drafts = buildInitialDrafts(members);
    const result = applyMemberConfigToSameCli(members, drafts, 'missing-slot');
    expect(result.updatedCount).toBe(0);
  });
});

describe('computeTeamConfigChanges', () => {
  it('returns only editable teammates whose drafted model or mode changed', () => {
    const members = createMembers();
    const drafts = buildInitialDrafts(members);
    drafts['slot-1'] = { model: 'claude-opus-4', mode: 'default' };
    drafts['slot-3'] = { model: 'gpt-5-codex', mode: 'yolo' };
    drafts['slot-4'] = { model: 'claude-opus-4', mode: 'yolo' };

    const changes = computeTeamConfigChanges(members, drafts);

    expect(changes).toHaveLength(2);
    expect(changes[0]).toMatchObject({
      id: 'slot-1',
      modelChanged: true,
      modeChanged: false,
      rawModelValue: 'claude-opus-4',
    });
    expect(changes[1]).toMatchObject({
      id: 'slot-3',
      modelChanged: false,
      modeChanged: true,
      mode: 'yolo',
    });
  });

  it('returns an empty array when no drafts differ from current values', () => {
    const members = createMembers();
    const drafts = buildInitialDrafts(members);
    expect(computeTeamConfigChanges(members, drafts)).toEqual([]);
  });

  it('tracks CLI switches with nextCli, previousBackendKey, and resolved model/mode', () => {
    const members = createMembers();
    members[1].cliOptions = [
      {
        value: 'claude',
        label: 'Claude Code',
        assistantId: 'asst-claude',
        models: members[1].models,
        modes: members[1].modes,
      },
      {
        value: 'codex',
        label: 'Codex',
        assistantId: 'asst-codex',
        models: [{ value: 'gpt-5-codex', modelId: 'gpt-5-codex', label: 'GPT-5 Codex' }],
        modes: [{ value: 'yolo', label: 'YOLO' }],
      },
    ];
    const drafts = buildInitialDrafts(members);
    drafts['slot-2'] = { cli: 'codex', model: 'gpt-5-codex', mode: 'yolo' };

    const changes = computeTeamConfigChanges(members, drafts);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      id: 'slot-2',
      backendKey: 'codex',
      previousBackendKey: 'claude',
      cliChanged: true,
      modelChanged: true,
      modeChanged: true,
      rawModelValue: 'gpt-5-codex',
      mode: 'yolo',
      nextCli: { value: 'codex', label: 'Codex', assistantId: 'asst-codex' },
    });
  });
});

it('stages only unique matching teammate assignments without changing permissions or deleting slots', () => {
  const lead = createMembers()[0];
  const worker = {
    ...lead,
    id: 'worker',
    name: 'Marketing Agent',
    isLeader: false,
    cliOptions: [
      {
        value: 'aionrs',
        label: 'AionRS',
        assistantId: 'bare:rs',
        modes: [],
        models: [{ value: 'or::mini', modelId: 'mini', label: 'Mini', group: 'OpenRouter', providerId: 'or' }],
      },
    ],
  };
  const members = [lead, worker];
  const line = '- **`Marketing Agent`** → OpenRouter · `mini`';
  const { drafts } = draftTeamProposal(
    members,
    [line, 'Lead Claude → OpenRouter · mini', 'Remove an errored duplicate'].join('\n')
  );
  expect(computeTeamConfigChanges(members, drafts)).toEqual([
    expect.objectContaining({
      id: 'worker',
      cliChanged: true,
      modeChanged: false,
      model: expect.objectContaining({ providerId: 'or', modelId: 'mini' }),
    }),
  ]);
  for (const input of [line + '\n' + line, line.replace('mini', 'missing'), line.replace('OpenRouter', 'other')]) {
    expect(computeTeamConfigChanges(members, draftTeamProposal(members, input).drafts)).toEqual([]);
  }
  expect(draftTeamProposal([...members, { ...worker, id: 'other' }], line).unresolved).toHaveLength(1);
});
