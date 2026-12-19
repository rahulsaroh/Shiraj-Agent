import WorkProjectsPage from '@renderer/pages/workProject/WorkProjectsPage';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { SWRConfig } from 'swr';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@renderer/components/workspace/WorkspaceFolderSelect', () => ({
  default: ({ onChange }: { onChange: (path: string) => void }) => (
    <button onClick={() => onChange('/chosen')}>Choose folder</button>
  ),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shows the fallback without the desktop API', () => {
  vi.stubGlobal('electronAPI', undefined);
  render(<WorkProjectsPage />);
  expect(screen.getByText('common.loadFailed')).toBeTruthy();
  expect(screen.queryByText('common.add')).toBeNull();
});

it('saves explicit instructions and a folder selected through the workspace selector', async () => {
  const create = vi.fn().mockResolvedValue({ id: 'project', name: 'Demo', roots: [], instructions: [] });
  vi.stubGlobal('electronAPI', { workProject: { list: vi.fn().mockResolvedValue([]), create } });
  render(<WorkProjectsPage />);
  const add = await screen.findByRole('button', { name: 'common.add' });
  await vi.waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(add);
  fireEvent.change(screen.getByLabelText('team.organization.projectName'), { target: { value: 'Demo' } });
  fireEvent.change(screen.getByLabelText('settings.assistantEngineSection'), { target: { value: 'acp' } });
  fireEvent.change(screen.getByLabelText('cron.detail.instructions'), { target: { value: 'Run tests' } });
  fireEvent.click(screen.getByRole('button', { name: 'Choose folder' }));
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
  await vi.waitFor(() =>
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Demo',
        roots: [{ id: expect.any(String), path: '/chosen' }],
        instructions: ['Run tests'],
      })
    )
  );
  expect(await screen.findByText('Demo')).toBeTruthy();
});

it('edits and deletes by ID without changing existing root IDs', async () => {
  const original = {
    id: 'project',
    name: 'Original',
    roots: [{ id: 'root', path: '/chosen' }],
    instructions: ['First', 'Second'],
    backend: 'acp',
    model: null,
    permissionMode: null,
  };
  const update = vi.fn().mockResolvedValue({ ...original, name: 'Renamed' });
  const remove = vi.fn().mockResolvedValue(true);
  vi.stubGlobal('electronAPI', {
    workProject: { list: vi.fn().mockResolvedValue([original]), update, delete: remove },
  });
  render(<WorkProjectsPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'common.edit' }));
  fireEvent.change(screen.getByLabelText('team.organization.projectName'), { target: { value: 'Renamed' } });
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
  expect(await screen.findByText('Renamed')).toBeTruthy();
  expect(update).toHaveBeenCalledWith(
    'project',
    expect.objectContaining({ roots: original.roots, instructions: original.instructions })
  );
  fireEvent.click(screen.getByRole('button', { name: 'common.delete' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'common.delete' }));
  await vi.waitFor(() => expect(screen.queryByText('Renamed')).toBeNull());
  expect(remove).toHaveBeenCalledWith('project');
});

it('lists active, expired, and revoked folder grants, creates via picker, and revokes via bridge', async () => {
  const project = {
    id: 'proj-grants',
    name: 'Grant Project',
    roots: [{ id: 'root-1', path: '/workspace' }],
    instructions: [],
    backend: 'acp',
    model: null,
    permissionMode: null,
  };
  const now = Date.now();
  const listGrants = vi.fn().mockResolvedValue([
    {
      id: 'grant-active',
      projectId: 'proj-grants',
      rootPath: '/extra/active',
      scope: 'write',
      createdAt: now - 1000,
      expiresAt: null,
    },
    {
      id: 'grant-expired',
      projectId: 'proj-grants',
      rootPath: '/extra/expired',
      scope: 'read',
      createdAt: now - 5000,
      expiresAt: now - 1000,
    },
    {
      id: 'grant-revoked',
      projectId: 'proj-grants',
      rootPath: '/extra/revoked',
      scope: 'read',
      createdAt: now - 5000,
      expiresAt: null,
      revokedAt: now - 500,
    },
  ]);
  const createGrant = vi.fn().mockResolvedValue({
    id: 'grant-new',
    projectId: 'proj-grants',
    rootPath: '/chosen',
    scope: 'write',
    createdAt: now,
    expiresAt: now + 60 * 60_000,
  });
  const revokeGrant = vi.fn().mockResolvedValue(true);

  vi.stubGlobal('electronAPI', {
    workProject: { list: vi.fn().mockResolvedValue([project]) },
    orgFolderGrants: { list: listGrants, create: createGrant, revoke: revokeGrant },
  });

  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <WorkProjectsPage />
    </SWRConfig>
  );

  expect(await screen.findByText('/extra/active')).toBeTruthy();
  expect(screen.getByText('/extra/expired')).toBeTruthy();
  expect(screen.getByText('/extra/revoked')).toBeTruthy();
  expect(screen.getByText('org.folderGrants.statusActive')).toBeTruthy();
  expect(screen.getByText('org.folderGrants.statusExpired')).toBeTruthy();
  expect(screen.getByText('org.folderGrants.statusRevoked')).toBeTruthy();
  expect(listGrants).toHaveBeenCalledWith('proj-grants');

  const revokeButtons = screen.getAllByRole('button', { name: 'common.revoke' });
  expect(revokeButtons).toHaveLength(1);
  fireEvent.click(revokeButtons[0]);
  await waitFor(() => expect(revokeGrant).toHaveBeenCalledWith('grant-active'));

  fireEvent.click(screen.getByRole('button', { name: 'Choose folder' }));
  fireEvent.click(screen.getByLabelText('org.folderGrants.scopeLabel'));
  fireEvent.click(await screen.findByRole('option', { name: 'org.folderGrants.scopeWrite' }));
  fireEvent.click(screen.getByLabelText('org.folderGrants.expiryLabel'));
  fireEvent.click(await screen.findByRole('option', { name: 'org.folderGrants.expiry1h' }));
  fireEvent.click(screen.getByRole('button', { name: 'org.folderGrants.grant' }));
  await waitFor(() =>
    expect(createGrant).toHaveBeenCalledWith({
      projectId: 'proj-grants',
      rootPath: '/chosen',
      scope: 'write',
      ttlMinutes: 60,
    })
  );
});
