import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeamAssistant } from '@/common/types/team/teamTypes';

vi.mock('@/renderer/pages/team/components/AgentStatusBadge', () => ({
  default: ({ testId, status }: { testId: string; status: string }) => (
    <span data-testid={testId} data-status={status} />
  ),
}));

vi.mock('@/renderer/pages/team/components/TeamAgentIdentity', () => ({
  default: ({
    assistant_name,
    nameTestId,
    avatarOverlay,
  }: {
    assistant_name: string;
    nameTestId?: string;
    avatarOverlay?: React.ReactNode;
  }) => (
    <span data-testid={nameTestId}>
      {avatarOverlay}
      {assistant_name}
    </span>
  ),
}));

vi.mock('@/renderer/pages/team/components/memberPicker/TeamAddMemberPopover', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import TeamTabs from '@/renderer/pages/team/components/TeamTabs';
import { TeamTabsProvider } from '@/renderer/pages/team/hooks/TeamTabsContext';

const renameAssistantMock = vi.fn();

const assistants: TeamAssistant[] = [
  {
    slot_id: 'lead-slot',
    conversation_id: 'lead-conv',
    role: 'leader',
    assistant_backend: 'claude',
    assistant_name: 'Lead',
    status: 'idle',
  },
  {
    slot_id: 'worker-slot',
    conversation_id: 'worker-conv',
    role: 'teammate',
    assistant_backend: 'claude',
    assistant_name: 'Worker',
    status: 'idle',
  },
];

const renderTabs = (warmingUp: boolean, members = assistants) =>
  render(
    <TeamTabsProvider
      assistants={members}
      statusMap={new Map()}
      defaultActiveSlotId='lead-slot'
      team_id='team-1'
      renameAssistant={renameAssistantMock}
    >
      <TeamTabs warmingUp={warmingUp} />
    </TeamTabsProvider>
  );

describe('TeamTabs', () => {
  it('shows live work status on the roster even before the status feed catches up', () => {
    render(
      <TeamTabsProvider
        assistants={assistants}
        statusMap={new Map()}
        defaultActiveSlotId='lead-slot'
        team_id='team-1'
        renameAssistant={renameAssistantMock}
      >
        <TeamTabs slotWorkBySlot={{ 'worker-slot': { state: 'running' } }} />
      </TeamTabsProvider>
    );
    expect(screen.getByTestId('team-tab-status-worker-slot')).toHaveAttribute('data-status', 'active');
    expect(screen.getByTestId('team-tab-status-lead-slot')).toHaveAttribute('data-status', 'idle');
    expect(screen.queryByTestId('team-active-members')).not.toBeInTheDocument();
  });
  it('hides the active row when nobody is working', () => {
    renderTabs(false);
    expect(screen.queryByTestId('team-active-members')).not.toBeInTheDocument();
  });
  beforeEach(() => {
    renameAssistantMock.mockReset();
    localStorage.clear();
  });

  it('does not allow tab rename while the team is still warming up', () => {
    renderTabs(true);

    fireEvent.doubleClick(screen.getByTestId('team-tab-worker-slot'));

    expect(screen.queryByTestId('team-tab-edit-worker-slot')).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('Worker')).not.toBeInTheDocument();
    expect(renameAssistantMock).not.toHaveBeenCalled();
  });

  it('allows member ops once warmup has ended (ready or failed)', () => {
    renderTabs(false);

    // hover reveals the rename affordance and double-click enters edit mode
    fireEvent.mouseEnter(screen.getByTestId('team-tab-worker-slot'));
    fireEvent.doubleClick(screen.getByTestId('team-tab-worker-slot'));

    expect(screen.getByDisplayValue('Worker')).toBeInTheDocument();
  });

  it('reveals a drag handle on teammate hover but never on the leader', () => {
    renderTabs(false);

    fireEvent.mouseEnter(screen.getByTestId('team-tab-worker-slot'));
    expect(screen.getByTestId('team-tab-drag-worker-slot')).toBeInTheDocument();

    fireEvent.mouseEnter(screen.getByTestId('team-tab-lead-slot'));
    expect(screen.queryByTestId('team-tab-drag-lead-slot')).not.toBeInTheDocument();
  });

  it('does not switch tabs when the drag handle is clicked', () => {
    renderTabs(false);

    // Active tab starts as the leader
    expect(screen.getByTestId('team-tab-lead-slot')).toHaveAttribute('data-active', 'true');

    fireEvent.mouseEnter(screen.getByTestId('team-tab-worker-slot'));
    fireEvent.click(screen.getByTestId('team-tab-drag-worker-slot'));

    expect(screen.getByTestId('team-tab-lead-slot')).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('team-tab-worker-slot')).toHaveAttribute('data-active', 'false');
  });

  it('renders the members dropdown button for multiple team members', () => {
    renderTabs(false);

    expect(screen.getByTestId('team-tab-members-dropdown-btn')).toBeInTheDocument();
  });

  it('shows initials while an avatar loads and if it fails', async () => {
    renderTabs(false, [
      assistants[0],
      { ...assistants[1], assistant_name: 'DevOps / Automation Engineer', icon: 'avatar.png' },
    ]);
    fireEvent.click(screen.getByTestId('team-tab-members-dropdown-btn'));
    const row = await screen.findByTestId('team-dropdown-member-worker-slot');
    const image = row.querySelector('img')!;
    expect(row.textContent).toContain('DA');
    fireEvent.load(image);
    expect(row.textContent).not.toContain('DA');
    fireEvent.error(image);
    expect(row.textContent).toContain('DA');
  });

  it('renders emoji directly and uses initials for missing icons', async () => {
    renderTabs(false, [assistants[0], { ...assistants[1], icon: '🎬' }]);
    fireEvent.click(screen.getByTestId('team-tab-members-dropdown-btn'));
    const panel = await screen.findByTestId('team-members-dropdown-panel');
    expect(panel.querySelector('img')).toBeNull();
    expect(screen.getByText('🎬')).toBeTruthy();
    expect(screen.getByText('L')).toBeTruthy();
  });

  it('filters member tabs using the search/filter input', () => {
    renderTabs(false);

    // Toggle filter input
    const filterToggle = screen.getByTestId('team-tab-filter-toggle');
    fireEvent.click(filterToggle);

    const filterInput = screen.getByTestId('team-tab-filter-input');
    expect(filterInput).toBeInTheDocument();

    // Type query to filter
    fireEvent.change(filterInput, { target: { value: 'Work' } });

    expect(screen.queryByTestId('team-tab-lead-slot')).not.toBeInTheDocument();
    expect(screen.getByTestId('team-tab-worker-slot')).toBeInTheDocument();

    // Clear filter
    fireEvent.change(filterInput, { target: { value: '' } });
    expect(screen.getByTestId('team-tab-lead-slot')).toBeInTheDocument();
    expect(screen.getByTestId('team-tab-worker-slot')).toBeInTheDocument();
  });

  it('reorders teammates via move left/right controls, keeps leader first, and persists order', () => {
    const teamMembers: TeamAssistant[] = [
      assistants[0],
      {
        slot_id: 'alpha-slot',
        conversation_id: 'alpha-conv',
        role: 'teammate',
        assistant_backend: 'claude',
        assistant_name: 'Alpha',
        status: 'idle',
      },
      {
        slot_id: 'beta-slot',
        conversation_id: 'beta-conv',
        role: 'teammate',
        assistant_backend: 'claude',
        assistant_name: 'Beta',
        status: 'idle',
      },
      {
        slot_id: 'gamma-slot',
        conversation_id: 'gamma-conv',
        role: 'teammate',
        assistant_backend: 'claude',
        assistant_name: 'Gamma',
        status: 'idle',
      },
    ];

    const getRenderedOrder = () =>
      screen.getAllByTestId(/^team-tab-(lead|alpha|beta|gamma)-slot$/).map((el) => el.getAttribute('data-testid'));

    const view = renderTabs(false, teamMembers);
    expect(getRenderedOrder()).toEqual([
      'team-tab-lead-slot',
      'team-tab-alpha-slot',
      'team-tab-beta-slot',
      'team-tab-gamma-slot',
    ]);

    // Leader never gets move buttons
    fireEvent.mouseEnter(screen.getByTestId('team-tab-lead-slot'));
    expect(screen.queryByTestId('team-tab-move-left-lead-slot')).not.toBeInTheDocument();
    expect(screen.queryByTestId('team-tab-move-right-lead-slot')).not.toBeInTheDocument();

    // First teammate has move-left disabled
    fireEvent.mouseEnter(screen.getByTestId('team-tab-alpha-slot'));
    expect(screen.getByTestId('team-tab-move-left-alpha-slot')).toBeDisabled();
    expect(screen.getByTestId('team-tab-move-right-alpha-slot')).not.toBeDisabled();

    // Move Gamma left (swap with Beta); active tab remains leader
    fireEvent.mouseEnter(screen.getByTestId('team-tab-gamma-slot'));
    expect(screen.getByTestId('team-tab-move-right-gamma-slot')).toBeDisabled();
    fireEvent.click(screen.getByTestId('team-tab-move-left-gamma-slot'));

    expect(getRenderedOrder()).toEqual([
      'team-tab-lead-slot',
      'team-tab-alpha-slot',
      'team-tab-gamma-slot',
      'team-tab-beta-slot',
    ]);
    expect(screen.getByTestId('team-tab-lead-slot')).toHaveAttribute('data-active', 'true');
    expect(JSON.parse(localStorage.getItem('team-assistant-order-team-1') ?? '[]')).toEqual([
      'alpha-slot',
      'gamma-slot',
      'beta-slot',
    ]);

    // Persists across remount
    view.unmount();
    renderTabs(false, teamMembers);
    expect(getRenderedOrder()).toEqual([
      'team-tab-lead-slot',
      'team-tab-alpha-slot',
      'team-tab-gamma-slot',
      'team-tab-beta-slot',
    ]);
  });

  it('loads the target team stored order when team_id changes', () => {
    const team1Members: TeamAssistant[] = [
      assistants[0],
      {
        slot_id: 'alpha-slot',
        conversation_id: 'alpha-conv',
        role: 'teammate',
        assistant_backend: 'claude',
        assistant_name: 'Alpha',
        status: 'idle',
      },
      {
        slot_id: 'beta-slot',
        conversation_id: 'beta-conv',
        role: 'teammate',
        assistant_backend: 'claude',
        assistant_name: 'Beta',
        status: 'idle',
      },
    ];
    const team2Members: TeamAssistant[] = [
      {
        slot_id: 'lead-2',
        conversation_id: 'lead-2-conv',
        role: 'leader',
        assistant_backend: 'claude',
        assistant_name: 'Lead 2',
        status: 'idle',
      },
      {
        slot_id: 'x-slot',
        conversation_id: 'x-conv',
        role: 'teammate',
        assistant_backend: 'claude',
        assistant_name: 'X',
        status: 'idle',
      },
      {
        slot_id: 'y-slot',
        conversation_id: 'y-conv',
        role: 'teammate',
        assistant_backend: 'claude',
        assistant_name: 'Y',
        status: 'idle',
      },
    ];

    localStorage.setItem('team-assistant-order-team-2', JSON.stringify(['y-slot', 'x-slot']));

    const { rerender } = render(
      <TeamTabsProvider
        assistants={team1Members}
        statusMap={new Map()}
        defaultActiveSlotId='lead-slot'
        team_id='team-1'
        renameAssistant={renameAssistantMock}
      >
        <TeamTabs />
      </TeamTabsProvider>
    );

    rerender(
      <TeamTabsProvider
        assistants={team2Members}
        statusMap={new Map()}
        defaultActiveSlotId='lead-2'
        team_id='team-2'
        renameAssistant={renameAssistantMock}
      >
        <TeamTabs />
      </TeamTabsProvider>
    );

    const renderedIds = screen
      .getAllByTestId(/^team-tab-(lead-2|x-slot|y-slot)$/)
      .map((el) => el.getAttribute('data-testid'));
    expect(renderedIds).toEqual(['team-tab-lead-2', 'team-tab-y-slot', 'team-tab-x-slot']);
  });
});
