/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockSetOption = vi.fn();
const mockResize = vi.fn();
const mockDispose = vi.fn();
const mockInit = vi.fn(() => ({
  setOption: mockSetOption,
  resize: mockResize,
  dispose: mockDispose,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? _key,
  }),
}));

vi.mock('@renderer/pages/organization/ecosystem/charts/echartsSetup', () => ({
  loadECharts: vi.fn(() => Promise.resolve({ init: mockInit })),
  readSemanticChartTheme: vi.fn(() => ({
    primary: '#165dff',
    success: '#00b42a',
    warning: '#ff7d00',
    danger: '#f53f3f',
    info: '#14c9c9',
    accent: '#722ed1',
    textPrimary: '#1d2129',
    textSecondary: '#4e5969',
    textTertiary: '#86909c',
    border: '#e5e6eb',
    bgBase: '#ffffff',
    bgSurface: '#f7f8fa',
    bgTrack: '#f2f3f5',
  })),
}));

import { DualOverlayChart } from '@renderer/pages/organization/ecosystem/charts/DualOverlayChart';

describe('DualOverlayChart stability (no jitter / re-init on parent rerenders)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps a single ECharts instance and does not re-init or re-animate when parent passes fresh inline prop objects with identical data', async () => {
    const { rerender, unmount } = render(
      <DualOverlayChart
        labels={['12-25', '12-26', '12-27']}
        barSeries={{ name: 'Exercise (min)', data: [30, 45, 50], colorKey: 'primary' }}
        lineSeries={{ name: 'Steps', data: [7000, 8200, 9100], colorKey: 'success', yAxisIndex: 1 }}
        goalTarget={{ label: '45m', value: 45 }}
      />
    );

    await waitFor(() => {
      expect(mockInit).toHaveBeenCalledTimes(1);
      expect(mockSetOption).toHaveBeenCalledTimes(1);
    });

    // Re-render multiple times with fresh inline object/array literals but identical values
    for (let i = 0; i < 5; i++) {
      rerender(
        <DualOverlayChart
          labels={['12-25', '12-26', '12-27']}
          barSeries={{ name: 'Exercise (min)', data: [30, 45, 50], colorKey: 'primary' }}
          lineSeries={{ name: 'Steps', data: [7000, 8200, 9100], colorKey: 'success', yAxisIndex: 1 }}
          goalTarget={{ label: '45m', value: 45 }}
        />
      );
    }

    expect(mockInit).toHaveBeenCalledTimes(1);
    expect(mockDispose).toHaveBeenCalledTimes(0);
    expect(mockSetOption).toHaveBeenCalledTimes(1);

    // When actual data DOES change, it updates in-place with animation disabled (no dispose/re-init!)
    rerender(
      <DualOverlayChart
        labels={['12-25', '12-26', '12-27']}
        barSeries={{ name: 'Exercise (min)', data: [30, 45, 65], colorKey: 'primary' }}
        lineSeries={{ name: 'Steps', data: [7000, 8200, 10200], colorKey: 'success', yAxisIndex: 1 }}
        goalTarget={{ label: '45m', value: 45 }}
      />
    );

    expect(mockInit).toHaveBeenCalledTimes(1);
    expect(mockDispose).toHaveBeenCalledTimes(0);
    expect(mockSetOption).toHaveBeenCalledTimes(2);
    const secondCallOption = mockSetOption.mock.calls[1][0] as {
      animation?: boolean;
      animationDurationUpdate?: number;
    };
    expect(secondCallOption.animation).toBe(false);
    expect(secondCallOption.animationDurationUpdate).toBe(0);

    unmount();
    expect(mockDispose).toHaveBeenCalledTimes(1);
  });
});
