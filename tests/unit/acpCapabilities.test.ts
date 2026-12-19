import {
  buildAcpCapabilitiesSnapshot,
  getCapability,
  isCapabilityAvailable,
} from '@/common/types/platform/acpCapabilities';
import type { AcpConfigOptionDto, AcpSessionModes } from '@/common/types/platform/acpTypes';
import { describe, expect, it } from 'vitest';

const claudeLikeOptions: AcpConfigOptionDto[] = [
  {
    id: 'model',
    category: 'model',
    option_type: 'select',
    current_value: 'claude-opus-5-5',
    options: [
      { value: 'claude-opus-5-5', name: 'Opus 5.5' },
      { value: 'claude-sonnet-5-5', name: 'Sonnet 5.5' },
    ],
  },
  {
    id: 'reasoning_effort',
    category: 'thought_level',
    option_type: 'select',
    current_value: 'high',
    options: [
      { value: 'low', name: 'Low' },
      { value: 'high', name: 'High' },
      { value: 'max', name: 'Max' },
    ],
  },
  {
    id: 'approval_mode',
    category: 'mode',
    option_type: 'select',
    current_value: 'default',
    options: [
      { value: 'default', name: 'Default' },
      { value: 'plan', name: 'Plan' },
    ],
  },
];

const claudeSessionModes: AcpSessionModes = {
  current_mode_id: 'plan',
  available_modes: [
    { id: 'default', name: 'Default' },
    { id: 'plan', name: 'Plan' },
  ],
};

describe('buildAcpCapabilitiesSnapshot', () => {
  it('exposes model, thought_level, mode for a Claude-like backend', () => {
    const snap = buildAcpCapabilitiesSnapshot(claudeLikeOptions, { backend: 'claude-code' });
    expect(snap.version).toBe(1);
    expect(snap.backend).toBe('claude-code');
    expect(getCapability(snap, 'model').values).toContain('claude-opus-5-5');
    expect(getCapability(snap, 'thought_level').currentValue).toBe('high');
    expect(getCapability(snap, 'mode').support).toBe('observed');
  });

  it('uses session modes when backend has no mode config option', () => {
    const snap = buildAcpCapabilitiesSnapshot(
      claudeLikeOptions.filter((o) => o.category !== 'mode'),
      { sessionModes: claudeSessionModes }
    );
    const mode = getCapability(snap, 'mode');
    expect(mode.optionId).toBe('');
    expect(mode.currentValue).toBe('plan');
    expect(mode.values).toEqual(['default', 'plan']);
  });

  it('collects unknown categories without dropping them', () => {
    const options: AcpConfigOptionDto[] = [
      ...claudeLikeOptions,
      {
        id: 'future_knob',
        category: 'future_knob',
        option_type: 'select',
        current_value: 'on',
        options: [{ value: 'on', name: 'On' }],
      },
    ];
    const snap = buildAcpCapabilitiesSnapshot(options);
    expect(snap.unknownCategories).toContain('future_knob');
    expect(getCapability(snap, 'future_knob').support).toBe('observed');
  });

  it('returns empty snapshot for null/empty config options', () => {
    const snap = buildAcpCapabilitiesSnapshot(null);
    expect(snap.capabilities).toEqual([]);
    expect(isCapabilityAvailable(snap, 'model')).toBe(false);
  });

  it('marks non-select options as unavailable without inventing values', () => {
    const options: AcpConfigOptionDto[] = [
      { id: 'model', category: 'model', option_type: 'text' as 'select', current_value: '', options: [] },
    ];
    const snap = buildAcpCapabilitiesSnapshot(options);
    expect(getCapability(snap, 'model').support).toBe('unavailable');
    expect(isCapabilityAvailable(snap, 'model')).toBe(false);
  });
});

describe('getCapability / isCapabilityAvailable', () => {
  it('returns unavailable entry for missing category on null snapshot', () => {
    expect(getCapability(null, 'model').support).toBe('unavailable');
    expect(getCapability(undefined, 'mode').values).toEqual([]);
  });

  it('is case-insensitive on category lookup', () => {
    const snap = buildAcpCapabilitiesSnapshot(claudeLikeOptions);
    expect(getCapability(snap, 'MODEL').support).toBe('observed');
    expect(isCapabilityAvailable(snap, 'THOUGHT_LEVEL')).toBe(true);
  });

  it('prefers observed entry over unavailable duplicate category', () => {
    const options: AcpConfigOptionDto[] = [
      { id: 'm1', category: 'model', option_type: 'text' as 'select', current_value: '', options: [] },
      claudeLikeOptions[0],
    ];
    const snap = buildAcpCapabilitiesSnapshot(options);
    expect(isCapabilityAvailable(snap, 'model')).toBe(true);
    expect(getCapability(snap, 'model').optionId).toBe('model');
  });
});
