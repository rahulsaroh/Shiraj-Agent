/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? _key,
  }),
}));

vi.mock('@/common/digest', () => ({
  useLatestDigest: () => ({
    digest: {
      id: 'digest_2026-12-26',
      generatedAt: Date.UTC(2026, 11, 26),
      periodStart: 0,
      periodEnd: Date.UTC(2026, 11, 26),
      dateString: '2026-12-26',
      runs: { completed: 0, failed: 0, waiting: 0, paused: 0, total: 0, items: [] },
      outputs: [],
      spend: { totalSpend: 0, hasUnknown: false, costText: '0.00' },
      approvals: [],
      markdown: '',
    },
    refresh: vi.fn(),
  }),
  generateMorningDigest: vi.fn(),
  deliverDigest: vi.fn().mockResolvedValue({ deliveredChannels: [] }),
}));

vi.mock('@renderer/pages/organization/ecosystem/briefing', () => ({
  MorningBriefingView: () => <div data-testid='mock-morning-briefing'>Briefing</div>,
}));

import TodayPage from '@renderer/pages/today/TodayPage';
import { OrgHealthDashboard, type HealthReport } from '@renderer/pages/organization/OrgHealthDashboard';

const pagesRoot = resolve(__dirname, '../../../packages/desktop/src/renderer/pages');

describe('Wide-screen fluid layouts for non-Settings screens', () => {
  it('removes narrow centered max-width caps from Scheduled Tasks, Today, Pipeline, FocusMindMap, and TestShowcase', () => {
    const filesWithoutCenteredMaxWidth = [
      'cron/ScheduledTasksPage/index.tsx',
      'cron/ScheduledTasksPage/TaskDetailPage.tsx',
      'today/TodayPage.tsx',
      'pipeline/PipelineTimelinePage.tsx',
      'organization/ecosystem/canvas/FocusMindMap2027.tsx',
      'TestShowcase.tsx',
    ];

    for (const relPath of filesWithoutCenteredMaxWidth) {
      const source = readFileSync(resolve(pagesRoot, relPath), 'utf8');
      expect(source, `${relPath} should not lock page content in a narrow centered wrapper`).not.toMatch(
        /\bmax-w-(?:800px|920px|960px|1200px|6xl)\b/
      );
    }
  });

  it('uses fluid full-width CSS grids in CostDashboard, AutomationDashboard, and CommandCenter', () => {
    const costCss = readFileSync(resolve(pagesRoot, 'costs/CostDashboard.module.css'), 'utf8');
    expect(costCss).not.toContain('minmax(0, 1600px)');
    expect(costCss).toContain('grid-template-columns: minmax(0, 1fr);');
    expect(costCss).toContain('repeat(auto-fit, minmax(min(440px, 100%), 1fr))');

    const automationCss = readFileSync(resolve(pagesRoot, 'organization/AutomationDashboard.module.css'), 'utf8');
    expect(automationCss).toContain('repeat(auto-fit, minmax(min(200px, 100%), 1fr))');

    const commandCenterCss = readFileSync(
      resolve(pagesRoot, 'organization/commandCenter/CommandCenter.module.css'),
      'utf8'
    );
    expect(commandCenterCss).toContain('repeat(auto-fit, minmax(min(190px, 100%), 1fr))');
    expect(commandCenterCss).toContain('repeat(auto-fit, minmax(min(340px, 100%), 1fr))');
    expect(commandCenterCss).toContain('repeat(auto-fit, minmax(min(460px, 100%), 1fr))');
  });

  it('lets Team Activity board lanes grow proportionally while preserving minimum column width', () => {
    const source = readFileSync(resolve(pagesRoot, 'team/activity/ActivityBoardLayout.tsx'), 'utf8');
    expect(source).toContain('flex-1 min-w-288px');
    expect(source).not.toContain('shrink-0 w-288px');
  });

  it('renders TodayPage with full-width fluid container classes', () => {
    render(
      <MemoryRouter>
        <TodayPage />
      </MemoryRouter>
    );
    const root = screen.getByTestId('today-page');
    expect(root.className).toContain('w-full');
    expect(root.className).not.toMatch(/max-w-/);
    expect(root.className).not.toContain('mx-auto');
  });

  it('renders OrgHealthDashboard checks in an auto-fit fluid grid without fixed Arco Col spans', () => {
    const report: HealthReport = {
      generatedAt: Date.UTC(2026, 11, 26),
      overall: 'ok',
      checks: [
        { subsystem: 'SQLite Database', status: 'ok', latencyMs: 2, message: 'Healthy', remediation: 'None.' },
        { subsystem: 'Job Queue', status: 'ok', message: 'Idle', remediation: 'None.' },
      ],
    };

    const { container } = render(<OrgHealthDashboard report={report} />);
    expect(screen.getByText('SQLite Database')).toBeInTheDocument();
    expect(screen.getByText('Job Queue')).toBeInTheDocument();
    const grid = container.querySelector('[style*="repeat(auto-fit"]');
    expect(grid).toBeTruthy();
  });
});
