import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import PetAssistant from '@renderer/pet/assistant/PetAssistant';

const api = vi.hoisted(() => ({
  runDirective: vi.fn(),
  list: vi.fn(),
  getFullBundle: vi.fn(),
  onOrgEvent: vi.fn(() => () => {}),
  decideDirectivePermission: vi.fn(),
  voice: vi.fn(),
}));
vi.mock('@/common', () => ({ ipcBridge: { org: api, orgTasks: api } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@renderer/hooks/system/useJarvisVoice', () => ({
  useJarvisVoice: (options: unknown) => {
    api.voice(options);
    return { voiceState: 'idle' };
  },
}));

it('loads paginated running work, routes typed and spoken turns to the nested lead and scopes approvals', async () => {
  api.getFullBundle.mockResolvedValue({
    hierarchy: {
      rootCeo: { id: 'root', ceoAgent: { name: 'CEO', id: 'chief' } },
      departments: [
        {
          id: 'dept',
          name: 'Studio',
          departmentCeoAgent: { id: 'head' },
          teams: [
            {
              id: 'team',
              name: 'Production',
              teamLeadAgent: { id: 'producer' },
              subTeams: [{ id: 'audio', name: 'Audio', teamLeadAgent: { id: 'engineer' } }],
            },
          ],
        },
      ],
    },
  });
  api.list
    .mockResolvedValueOnce({ tasks: [{ id: 'queued', status: 'planned', title: 'Queued' }], total: 2, hasMore: true })
    .mockResolvedValue({
      tasks: [{ id: 'task', status: 'in_progress', teamId: 'audio', departmentId: 'dept', title: 'Mix sound' }],
      total: 2,
      hasMore: false,
    });
  api.runDirective.mockResolvedValueOnce({ success: true, conversationId: 'session', summary: 'First reply' });
  const minimizePet = vi.fn();
  const onPetMinimized = vi.fn((_listener: () => void) => () => {});
  vi.stubGlobal('electronAPI', { minimizePet, onPetMinimized });
  const view = render(<PetAssistant />);
  await screen.findAllByText('CEO');
  const row = await screen.findByTitle('Mix sound');
  expect(screen.queryByText('Queued')).toBeNull();
  expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ statuses: ['in_progress'], offset: 1 }));
  fireEvent.click(row);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Status?' } });
  fireEvent.click(screen.getByText('common.send'));
  await screen.findByText('First reply');
  expect(api.runDirective).toHaveBeenCalledWith(
    expect.objectContaining({
      targetType: 'team_lead',
      departmentId: 'dept',
      teamId: 'audio',
      targetId: 'engineer',
      directive: 'Status?',
    })
  );
  fireEvent.click(screen.getByRole('button', { pressed: false }));
  const { sessionEnabled, onSendPrompt } = api.voice.mock.calls.at(-1)![0];
  expect(sessionEnabled).toBe(true);
  let finish: (result: unknown) => void;
  api.runDirective.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  act(() => {
    void onSendPrompt('Continue');
  });
  const command = api.runDirective.mock.calls[1][0];
  expect(command).toMatchObject({ directive: 'Continue', backendConversationId: 'session', targetId: 'engineer' });
  const event = vi.mocked(api.onOrgEvent).mock.calls.at(-1) as unknown as [(e: unknown) => void];
  for (const text of ['Mix', ' started']) {
    act(() =>
      event[0]({
        type: 'org.directiveActivity',
        payload: { runId: 'run-' + command.idempotencyKey, phase: 'responding', text },
      })
    );
  }
  expect(screen.getByText('Mix started')).toBeTruthy();
  const request = {
    requestId: 'request',
    description: 'Write mix',
    options: [{ kind: 'allow_once', option_id: 'once' }],
  };
  act(() => event[0]({ type: 'org.approvalRequested', payload: { ...request, runId: 'other' } }));
  expect(screen.queryByText('Write mix')).toBeNull();
  act(() =>
    event[0]({ type: 'org.approvalRequested', payload: { ...request, runId: 'run-' + command.idempotencyKey } })
  );
  api.decideDirectivePermission.mockResolvedValue({ ok: true });
  fireEvent.click(await screen.findByText('common.approve'));
  await waitFor(() =>
    expect(api.decideDirectivePermission).toHaveBeenCalledWith({
      requestId: 'request',
      allowed: true,
      optionId: 'once',
    })
  );
  await act(async () => {
    finish({ success: true, summary: 'Second reply' });
  });
  await screen.findByText('Second reply');
  expect(screen.queryByText('Mix started')).toBeNull();
  fireEvent.click(screen.getByLabelText('common.minimize'));
  expect(minimizePet).toHaveBeenCalledOnce();
  act(() => onPetMinimized.mock.calls.at(-1)![0]());
  expect(api.voice.mock.calls.at(-1)![0].sessionEnabled).toBe(false);
  expect(screen.getByText('Second reply')).toBeTruthy();
  view.unmount();
  vi.unstubAllGlobals();
});

it('allows switching between Teams and Sky Dive tabs from the mini-bot header', async () => {
  api.getFullBundle.mockResolvedValue({ hierarchy: { departments: [] } });
  api.list.mockResolvedValue({ tasks: [], total: 0, hasMore: false });
  vi.stubGlobal('electronAPI', {
    minimizePet: vi.fn(),
    onPetMinimized: vi.fn(() => () => {}),
    setPetAssistantCompact: vi.fn(),
    setPetState: vi.fn(),
    onPetOpenMode: vi.fn(() => () => {}),
    onSkyDiveEvent: vi.fn(() => () => {}),
    onSkyDiveHotkeyTriggered: vi.fn(() => () => {}),
    skyDiveGetSettings: vi
      .fn()
      .mockResolvedValue({ success: true, data: { shortcutEnabled: true, autoCompact: true } }),
  });

  const view = render(<PetAssistant />);
  fireEvent.click(screen.getByText('pet.skyDive.tab'));
  expect(await screen.findByTestId('skydive-panel')).toBeTruthy();
  fireEvent.click(screen.getByText('pet.skyDive.teamsTab'));
  expect(screen.queryByTestId('skydive-panel')).toBeNull();
  view.unmount();
  vi.unstubAllGlobals();
});
