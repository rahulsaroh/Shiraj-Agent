/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button } from '@arco-design/web-react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  AppChatTitle,
  HeaderTools,
  PaneActions,
  PaneHeaderProvider,
  UnifiedTeamHeader,
} from '@/renderer/pages/team/components/UnifiedTeamHeader';

describe('UnifiedTeamHeader', () => {
  it('renders the conversation title and controls on the top row and all members on the bottom row', () => {
    render(
      <UnifiedTeamHeader
        title={<span data-testid='chat-title'>Weekly planning</span>}
        controlsSlot={<span data-testid='view-toggle'>Parallel / Single / Board</span>}
        tabsSlot={<span data-testid='all-members'>All 5 Members</span>}
      />
    );

    const topRow = screen.getByTestId('unified-team-header-top');
    const tabsRow = screen.getByTestId('unified-team-header-tabs');

    expect(topRow).toContainElement(screen.getByTestId('chat-title'));
    expect(topRow).toContainElement(screen.getByTestId('view-toggle'));
    expect(tabsRow).toContainElement(screen.getByTestId('all-members'));
    expect(screen.queryByText(/Set Folder/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/New Task/i)).not.toBeInTheDocument();
  });

  it('moves the team title into the app title bar and keeps chat actions and members in their rows', () => {
    const { unmount } = render(
      <>
        <div id='app-titlebar-org-chat' data-testid='app-title' />
        <UnifiedTeamHeader
          moveTitleToAppBar
          title={<span>Techie Guy</span>}
          controlsSlot={<span>Settings</span>}
          tabsSlot={<span>Members</span>}
        />
      </>
    );
    expect(within(screen.getByTestId('app-title')).getByText('Techie Guy')).toBeInTheDocument();
    expect(within(screen.getByTestId('unified-team-header-top')).queryByText('Techie Guy')).toBeNull();
    expect(within(screen.getByTestId('unified-team-header-top')).getByText('Settings')).toBeInTheDocument();
    unmount();
  });

  it('shows a project identity separately from the editable chat title', () => {
    render(
      <>
        <div id='app-titlebar-org-chat' data-testid='app-title' />
        <AppChatTitle>My project</AppChatTitle>
        <UnifiedTeamHeader title='Weekly discussion' />
      </>
    );
    expect(within(screen.getByTestId('app-title')).getByText('My project')).toBeInTheDocument();
    expect(within(screen.getByTestId('unified-team-header-top')).getByText('Weekly discussion')).toBeInTheDocument();
  });

  it('retains the local title when there is no desktop title bar', () => {
    render(<UnifiedTeamHeader moveTitleToAppBar title='Team without title bar' />);
    expect(
      within(screen.getByTestId('unified-team-header-top')).getByText('Team without title bar')
    ).toBeInTheDocument();
  });

  it('keeps split chats scoped to their pane even when the application title bar exists', () => {
    render(
      <>
        <div id='app-titlebar-org-chat' data-testid='app-title' />
        <PaneHeaderProvider>
          <PaneActions />
          <UnifiedTeamHeader moveTitleToAppBar title='Split team' controlsSlot={<span>Split action</span>} />
        </PaneHeaderProvider>
      </>
    );
    expect(screen.getByTestId('app-title')).toBeEmptyDOMElement();
    expect(screen.getByText('Split action')).toBeInTheDocument();
  });

  it('omits the bottom tab row when tabsSlot is not provided', () => {
    render(<UnifiedTeamHeader title={<span>Active</span>} controlsSlot={<span>Controls</span>} />);
    expect(screen.queryByTestId('unified-team-header-tabs')).not.toBeInTheDocument();
  });

  it('moves controls into the matching pane only and restores them after resizing', async () => {
    const observers = new Map<Element, () => void>();
    const widths = [680, 1200];
    const onAction = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private callback: () => void) {}
        observe(element: Element) {
          if (!element.hasAttribute('data-header-row')) return;
          const index = Number(element.getAttribute('data-index'));
          Object.defineProperty(element, 'clientWidth', { configurable: true, get: () => widths[index] });
          observers.set(element, this.callback);
          this.callback();
        }
        unobserve() {}
        disconnect() {}
      }
    );
    try {
      render(
        <>
          {widths.map((_, i) => (
            <PaneHeaderProvider key={i}>
              <header data-header-row data-index={i} data-testid={'row-' + i}>
                Chat {i}
                <PaneActions />
              </header>
              <UnifiedTeamHeader
                title='Duplicate title'
                controlsSlot={
                  <HeaderTools primary={<span>Primary {i}</span>}>
                    <Button onClick={() => onAction(i)}>Secondary {i}</Button>
                  </HeaderTools>
                }
                tabsSlot={<span>Members {i}</span>}
              />
            </PaneHeaderProvider>
          ))}
        </>
      );
      const left = screen.getByTestId('row-0');
      const right = screen.getByTestId('row-1');
      expect(screen.queryByText('Duplicate title')).toBeNull();
      expect(within(left).getByText('Primary 0')).toBeInTheDocument();
      expect(within(left).queryByText('Secondary 0')).toBeNull();
      expect(within(right).getByText('Secondary 1')).toBeInTheDocument();
      fireEvent.click(within(left).getByRole('button'));
      fireEvent.click(await screen.findByText('Secondary 0'));
      expect(onAction).toHaveBeenCalledWith(0);
      widths[0] = 360;
      act(() => observers.get(left)?.());
      expect(within(left).queryByText('Primary 0')).toBeNull();
      widths[0] = 1150;
      act(() => observers.get(left)?.());
      expect(within(left).getByText('Secondary 0')).toBeInTheDocument();
      expect(within(right).queryByText('Secondary 0')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps pinned controls visible across narrow and medium widths while collapsing primary and children', () => {
    const observers = new Map<Element, () => void>();
    let currentWidth = 360;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private callback: () => void) {}
        observe(element: Element) {
          if (!element.hasAttribute('data-header-row')) return;
          Object.defineProperty(element, 'clientWidth', { configurable: true, get: () => currentWidth });
          observers.set(element, this.callback);
          this.callback();
        }
        unobserve() {}
        disconnect() {}
      }
    );
    try {
      render(
        <UnifiedTeamHeader
          title={<span>Team</span>}
          controlsSlot={
            <HeaderTools
              pinned={<Button data-testid='pinned-config-btn'>Config</Button>}
              primary={<span>Primary</span>}
            >
              <span>Overflow</span>
            </HeaderTools>
          }
        />
      );
      const topRow = screen.getByTestId('unified-team-header-top');
      expect(within(topRow).getByTestId('pinned-config-btn')).toBeInTheDocument();
      expect(within(topRow).queryByText('Primary')).toBeNull();
      expect(within(topRow).queryByText('Overflow')).toBeNull();

      currentWidth = 800;
      act(() => observers.get(topRow)?.());
      expect(within(topRow).getByTestId('pinned-config-btn')).toBeInTheDocument();
      expect(within(topRow).getByText('Primary')).toBeInTheDocument();
      expect(within(topRow).queryByText('Overflow')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
