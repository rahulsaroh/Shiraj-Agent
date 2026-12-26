/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  buildAutomationRoiWaterfall,
  buildOvernightClockGeometry,
  buildPolarBalanceWheel,
  buildProfitVsHatchedCostSeries,
  buildRollingWeeksHeatmap,
  buildYearInPixelsGrid,
  calculatePaceVelocityGauge,
} from '@/common/ecosystem';
import { ActivityHeatmap } from '@renderer/pages/organization/ecosystem/charts/ActivityHeatmap';
import { DualOverlayChart } from '@renderer/pages/organization/ecosystem/charts/DualOverlayChart';
import { MetricCardShell, type MetricTimeframe } from '@renderer/pages/organization/ecosystem/charts/MetricCardShell';
import { OvernightRadialClock } from '@renderer/pages/organization/ecosystem/charts/OvernightRadialClock';
import { PaceVelocityGauge } from '@renderer/pages/organization/ecosystem/charts/PaceVelocityGauge';
import { PolarBalanceWheel } from '@renderer/pages/organization/ecosystem/charts/PolarBalanceWheel';
import { ProfitCostWaterfall } from '@renderer/pages/organization/ecosystem/charts/ProfitCostWaterfall';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? _key,
  }),
}));

const mockSetOption = vi.fn();
const mockDispose = vi.fn();
const mockResize = vi.fn();

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({
    setOption: mockSetOption,
    resize: mockResize,
    dispose: mockDispose,
  })),
}));

vi.mock('echarts/charts', () => ({
  BarChart: {},
  LineChart: {},
  PieChart: {},
  CustomChart: {},
}));

vi.mock('echarts/components', () => ({
  GridComponent: {},
  TooltipComponent: {},
  LegendComponent: {},
  MarkLineComponent: {},
  MarkPointComponent: {},
}));

vi.mock('echarts/renderers', () => ({
  CanvasRenderer: {},
}));

describe('2027 Ecosystem Visual Chart Primitives & MetricCardShell', () => {
  it('renders OvernightRadialClock with concentric rings, ARIA label, and interactive segment select', () => {
    const start = Date.parse('2026-12-24T22:00:00Z');
    const end = Date.parse('2026-12-25T07:00:00Z');
    const geometry = buildOvernightClockGeometry(
      [
        {
          id: 'seg-yt-1',
          departmentId: 'dept-yt',
          departmentName: 'YouTube',
          agentName: 'Script Agent',
          category: 'youtube',
          title: 'Generated tutorial script',
          status: 'auto_completed',
          startedAt: Date.parse('2026-12-25T01:00:00Z'),
          endedAt: Date.parse('2026-12-25T02:00:00Z'),
          runId: 'run-1',
          artifactPath: null,
          costUsd: 0.35,
        },
        {
          id: 'seg-ig-1',
          departmentId: 'dept-ig',
          departmentName: 'Instagram',
          agentName: 'Carousel Agent',
          category: 'social',
          title: 'Carousel draft ready',
          status: 'waiting_approval',
          startedAt: Date.parse('2026-12-25T03:00:00Z'),
          endedAt: Date.parse('2026-12-25T03:45:00Z'),
          runId: 'run-2',
          artifactPath: null,
          costUsd: 0.2,
        },
      ],
      start,
      end
    );

    const onSelect = vi.fn();
    const { container } = render(<OvernightRadialClock geometry={geometry} onSelectSegment={onSelect} />);

    expect(screen.getByRole('img', { name: /Overnight agent clock/i })).toBeInTheDocument();
    expect(screen.getByText(/YouTube · 1/)).toBeInTheDocument();
    expect(screen.getByText(/Instagram · 1/)).toBeInTheDocument();

    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('viewBox', '-18 -18 276 276');
    const paths = container.querySelectorAll('svg path');
    expect(paths.length).toBe(2);
    fireEvent.click(paths[0]);
    expect(onSelect).toHaveBeenCalledWith('seg-yt-1');
  });

  it('renders PolarBalanceWheel with dotted previous-period baseline and clickable pillar buttons', () => {
    const wheel = buildPolarBalanceWheel([
      { id: 'health', label: 'Health', currentScore: 86, previousScore: 78 },
      { id: 'apps', label: 'Apps', currentScore: 74, previousScore: 70 },
      { id: 'youtube', label: 'YouTube', currentScore: 68, previousScore: 62 },
      { id: 'freelance', label: 'Freelance', currentScore: 80, previousScore: 75 },
      { id: 'mind', label: 'Mind', currentScore: 82, previousScore: 80 },
    ]);

    const onSelectPillar = vi.fn();
    const { container } = render(<PolarBalanceWheel wheel={wheel} onSelectPillar={onSelectPillar} />);

    expect(screen.getByRole('img', { name: /balance wheel/i })).toBeInTheDocument();
    expect(container.querySelector('svg')).toHaveAttribute('viewBox', '-24 -24 296 296');
    expect(container.querySelector('svg polygon')).toHaveAttribute('stroke-dasharray', '4 3');
    fireEvent.click(screen.getByRole('button', { name: /Health · 86/i }));
    expect(onSelectPillar).toHaveBeenCalledWith('health');
  });

  it('renders PaceVelocityGauge in both 220deg pace mode and 0-100 ring mode', () => {
    const metrics = calculatePaceVelocityGauge({ current: 18, target: 30, elapsedDays: 15, totalDays: 30 });
    render(<PaceVelocityGauge variant='pace' metrics={metrics} label='YouTube Monthly Uploads' unit='videos' />);
    expect(screen.getByRole('img', { name: /YouTube Monthly Uploads: 60% of target/i })).toBeInTheDocument();
    expect(screen.getByText('Ahead of pace')).toBeInTheDocument();

    render(
      <PaceVelocityGauge
        variant='ring'
        score={88}
        label='AI Gym Mentor Readiness'
        subtitle='Ready to ship'
        tone='success'
      />
    );
    expect(screen.getByRole('img', { name: /AI Gym Mentor Readiness: 88 out of 100/i })).toBeInTheDocument();
    expect(screen.getByText('Ready to ship')).toBeInTheDocument();
  });

  it('renders ActivityHeatmap in both rolling 38-week and 12x31 Year-in-Pixels modes', () => {
    const rolling = buildRollingWeeksHeatmap({ '2026-12-25': 5 }, 38, '2026-12-25');
    const { container: c1 } = render(<ActivityHeatmap mode='weeks' heatmap={rolling} unitLabel='habits' />);
    expect(screen.getByRole('img', { name: /38-week activity heatmap/i })).toBeInTheDocument();
    expect(c1.querySelectorAll('svg rect').length).toBe(38 * 7);

    const pixels = buildYearInPixelsGrid({ '2027-01-01': 4 }, 2027);
    const { container: c2 } = render(<ActivityHeatmap mode='year_in_pixels' grid={pixels} unitLabel='mood' />);
    expect(screen.getByRole('img', { name: /2027 Year in Pixels matrix/i })).toBeInTheDocument();
    expect(c2.querySelectorAll('svg rect').length).toBe(365);
  });

  it('mounts DualOverlayChart and ProfitCostWaterfall lazily via tree-shaken echarts/core', async () => {
    mockSetOption.mockClear();

    render(
      <DualOverlayChart
        labels={['W1', 'W2', 'W3']}
        barSeries={{ name: 'Videos Posted', data: [2, 3, 4] }}
        lineSeries={{ name: 'Views (k)', data: [12, 19, 31] }}
        goalTarget={{ label: 'Weekly Goal', value: 3 }}
        ariaLabel='YouTube Output vs Views'
      />
    );
    expect(screen.getByRole('img', { name: 'YouTube Output vs Views' })).toBeInTheDocument();

    const waterfall = buildAutomationRoiWaterfall(
      [
        {
          id: 'r1',
          departmentId: 'Freelance',
          projectId: null,
          label: 'Client',
          kind: 'revenue',
          amount: 1200,
          currency: 'USD',
          dateKey: '2026-12-24',
          notes: null,
          createdAt: 0,
        },
      ],
      [{ dateKey: '2026-12-24', costUsd: 18 }],
      { windowDays: 30, referenceDateKey: '2026-12-25' }
    );
    const monthly = buildProfitVsHatchedCostSeries(
      [],
      { '2026-12': 18 },
      { months: 3, referenceDateKey: '2026-12-25' }
    );
    const onWindowChange = vi.fn();

    render(<ProfitCostWaterfall mode='waterfall' waterfall={waterfall} />);
    render(
      <ProfitCostWaterfall
        mode='profit_cost'
        monthlySeries={monthly}
        monthsWindow={3}
        onMonthsWindowChange={onWindowChange}
      />
    );

    expect(screen.getByRole('img', { name: /30-day Automation Impact ROI Waterfall/i })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Solid Profit vs Hatched Cost chart/i })).toBeInTheDocument();

    await waitFor(
      () => {
        expect(mockSetOption).toHaveBeenCalledTimes(3);
      },
      { timeout: 4000 }
    );

    // P2-10: DualOverlayChart markLine label uses insideEndTop so it never collides with right Y-axis ticks
    const dualOpt = mockSetOption.mock.calls[0]?.[0] as {
      series?: Array<{ markLine?: { label?: { position?: string } } }>;
    };
    expect(dualOpt?.series?.[0]?.markLine?.label?.position).toBe('insideEndTop');

    // P2-12: ProfitCostWaterfall forces interval: 0 so zero X-axis labels are skipped
    const waterfallOpt = mockSetOption.mock.calls[1]?.[0] as {
      xAxis?: { axisLabel?: { interval?: number; overflow?: string } };
    };
    expect(waterfallOpt?.xAxis?.axisLabel?.interval).toBe(0);
    expect(waterfallOpt?.xAxis?.axisLabel?.overflow).toBe('truncate');
  });

  it('renders MetricCardShell with AI Narrative Verdict, provenance badges, and timeframe cycle button', () => {
    let current: MetricTimeframe = '7d';
    const onCycle = vi.fn((next: MetricTimeframe) => {
      current = next;
    });

    const { rerender } = render(
      <MetricCardShell
        title='Gym Mentor Volume'
        verdict='Push volume up 14% this week with 2 new PRs.'
        verdictTone='calm'
        timeframe={current}
        onCycleTimeframe={onCycle}
        provenance={{ sourceLabel: 'Gym Mentor Sheet', status: 'live', freshnessLabel: '4m ago' }}
      >
        <div>Chart body</div>
      </MetricCardShell>
    );

    expect(screen.getByText('Gym Mentor Volume')).toBeInTheDocument();
    expect(screen.getByText('Push volume up 14% this week with 2 new PRs.')).toBeInTheDocument();
    expect(screen.getByText(/Gym Mentor Sheet · 4m ago/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Timeframe 7d' }));
    expect(onCycle).toHaveBeenCalledWith('30d');

    rerender(
      <MetricCardShell
        title='Gym Mentor Volume'
        timeframe='30d'
        onCycleTimeframe={onCycle}
        provenance={{ sourceLabel: 'Phone PWA', status: 'queued', queuedCount: 2 }}
      >
        <div>Chart body</div>
      </MetricCardShell>
    );
    expect(screen.getByText(/Phone PWA · 2 queued/)).toBeInTheDocument();
  });
});
