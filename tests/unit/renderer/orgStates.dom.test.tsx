/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * R4.6: shared organization empty/loading/error state views render their
 * starter actions and fall back sensibly when no action/message is given.
 */

import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { OrgEmptyState, OrgErrorState, OrgLoadingState } from '@/renderer/components/org-states/OrgStateViews';
import { OrgCanvasEmptyState } from '@/renderer/pages/organization/components/OrgCanvasLegend';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

describe('OrgEmptyState', () => {
  it('renders title/description and invokes primary and secondary actions', () => {
    const onPrimary = vi.fn();
    const onSecondary = vi.fn();
    render(
      <OrgEmptyState
        title='Nothing here yet'
        description='Create your first department to get started.'
        primaryAction={{ label: 'Create department', onClick: onPrimary }}
        secondaryAction={{ label: 'Use starter template', onClick: onSecondary }}
      />
    );

    expect(screen.getByText('Nothing here yet')).toBeTruthy();
    expect(screen.getByText('Create your first department to get started.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Create department' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use starter template' }));
    expect(onPrimary).toHaveBeenCalledTimes(1);
    expect(onSecondary).toHaveBeenCalledTimes(1);
  });

  it('renders no buttons when no actions are provided', () => {
    render(<OrgEmptyState title='Inbox zero' description='Nothing is waiting for approval.' />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});

describe('OrgLoadingState', () => {
  it('announces loading via a status role with the default i18n label', () => {
    render(<OrgLoadingState />);
    expect(screen.getByRole('status').textContent).toContain('common.orgStates.loading');
  });

  it('uses a custom label when provided', () => {
    render(<OrgLoadingState label='Loading tasks…' />);
    expect(screen.getByText('Loading tasks…')).toBeTruthy();
  });
});

describe('OrgCanvasEmptyState', () => {
  it('hides the canvas empty state when the canvas has content', () => {
    render(<OrgCanvasEmptyState hasContent={true} onSeed={vi.fn()} />);
    expect(screen.queryByText('common.orgStates.canvasEmptyTitle')).toBeNull();
  });

  it('shows a seed action only when the canvas has no content', () => {
    const onSeed = vi.fn();
    render(<OrgCanvasEmptyState hasContent={false} onSeed={onSeed} />);
    fireEvent.click(screen.getByRole('button', { name: 'common.orgStates.canvasSeed' }));
    expect(onSeed).toHaveBeenCalledTimes(1);
    expect(screen.getByText('common.orgStates.canvasEmptyTitle')).toBeTruthy();
  });

  it('promotes the root CEO action and keeps the template action as secondary', () => {
    const onSeed = vi.fn();
    const onTalkToRootCeo = vi.fn();
    render(
      <OrgCanvasEmptyState hasContent={false} onSeed={onSeed} onTalkToRootCeo={onTalkToRootCeo} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'team.organization.talkToRootCeo' }));
    expect(onTalkToRootCeo).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'common.orgStates.canvasSeed' }));
    expect(onSeed).toHaveBeenCalledTimes(1);
  });
});

describe('OrgErrorState', () => {
  it('renders the provided message and invokes retry', () => {
    const onRetry = vi.fn();
    render(<OrgErrorState message='Team is unavailable.' onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText('Team is unavailable.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'common.orgStates.retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('falls back to the generic error description and hides retry without a handler', () => {
    render(<OrgErrorState message='   ' />);
    expect(screen.getByText('common.orgStates.errorDescription')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
