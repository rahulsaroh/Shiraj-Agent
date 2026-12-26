import { ipcBridge } from '@/common';
import { assistantRuntimeKey } from '@/common/types/agent/assistantTypes';
import type { WorkProject, WorkProjectInput } from '@/common/types/workProject/workProject';
import WorkspaceFolderSelect from '@renderer/components/workspace/WorkspaceFolderSelect';
import { Alert, Button, Input, Message, Modal } from '@arco-design/web-react';
import RecoveryPanel from '@renderer/pages/organization/RecoveryPanel';
import FolderGrantsPanel from './FolderGrantsPanel';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

type Draft = Omit<WorkProjectInput, 'instructions'> & { id?: string; instructions: string };

/** Manage desktop Work Project records without reading their directories. */
export default function WorkProjectsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const launch = async (project: WorkProject) => {
    if (!api) return;
    setBusy(true);
    try {
      const instructions = await api.composeInstructions(project.id);
      const assistants = await ipcBridge.assistants.list.invoke();
      const assistant = assistants.find(
        (item) => item.enabled !== false && assistantRuntimeKey(item) === project.backend
      );
      if (!assistant) {
        throw new Error('Project backend or model is unavailable');
      }
      await navigate('/', {
        state: {
          selectedAssistantId: assistant.id,
          workspace: project.roots[0].path,
          workProject: {
            instructions,
            backend: project.backend,
            model: project.model,
            permissionMode: project.permissionMode,
          },
        },
      });
    } catch {
      Message.error(t('conversation.createFailed'));
    } finally {
      setBusy(false);
    }
  };
  const api = window.electronAPI?.workProject;
  const recovery = window.electronAPI?.orgRecovery;
  const folderGrants = window.electronAPI?.orgFolderGrants;

  const [projects, setProjects] = useState<WorkProject[]>([]);
  const [draft, setDraft] = useState<Draft>();
  const [deleting, setDeleting] = useState<WorkProject>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!api) return;
    let active = true;
    setBusy(true);
    void api.list().then(
      (records) => {
        if (active) {
          setProjects(records);
          setBusy(false);
        }
      },
      () => {
        if (active) {
          setFailed(true);
          setBusy(false);
        }
      }
    );
    return () => {
      active = false;
    };
  }, [api]);

  if (!api) return <Alert type='info' content={t('common.loadFailed')} />;

  const save = async () => {
    if (!draft || busy) return;
    const { id, instructions, ...fields } = draft;
    const previous = projects.find((project) => project.id === id)?.instructions;
    const input = {
      ...fields,
      instructions: previous?.join('\n\n') === instructions ? previous : instructions ? [instructions] : [],
    };
    setBusy(true);
    setFailed(false);
    try {
      const saved = id ? await api.update(id, input) : await api.create(input);
      setProjects((records) =>
        id ? records.map((record) => (record.id === id ? saved : record)) : [...records, saved]
      );
      setDraft(undefined);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!deleting || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await api.delete(deleting.id);
      setProjects((records) => records.filter(({ id }) => id !== deleting.id));
      setDeleting(undefined);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className='h-full overflow-auto p-24px'>
      <div className='flex items-center gap-12px'>
        <h1>{t('team.organization.projects')}</h1>
        <Button
          type='primary'
          disabled={busy}
          onClick={() => {
            setFailed(false);
            setDraft({ name: '', roots: [], instructions: '', backend: '', model: null, permissionMode: null });
          }}
        >
          {t('common.add')}
        </Button>
      </div>
      {failed && !draft && !deleting && <Alert type='error' content={t('common.loadFailed')} />}
      <ul
        className='m-0 mt-16px list-none p-0 grid gap-12px'
        style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(420px, 100%), 1fr))' }}
      >
        {projects.map((project) => (
          <li
            key={project.id}
            className='flex flex-wrap items-start gap-12px rounded-10px border border-solid border-b-base bg-2 p-16px'
          >
            <div className='flex-1 min-w-0 break-all'>
              <strong>{project.name}</strong>
              <Button disabled={busy} onClick={() => void launch(project)}>
                {t('common.open')}
              </Button>
              <ul>
                {project.roots.map((root) => (
                  <li key={root.id}>
                    {root.path}
                    {recovery && (
                      <RecoveryPanel
                        rootPath={root.path}
                        workProjectId={project.id}
                        listRecovery={recovery.list}
                        restoreRecovery={recovery.restore}
                        planRestore={recovery.planRestore}
                        createRecovery={recovery.create}
                        createWorktree={recovery.createWorktree}
                        removeWorktree={recovery.removeWorktree}
                      />
                    )}
                  </li>
                ))}
              </ul>
              {folderGrants && <FolderGrantsPanel projectId={project.id} api={folderGrants} />}
            </div>
            <Button
              disabled={busy}
              onClick={() => {
                setFailed(false);
                setDraft({ ...project, instructions: project.instructions.join('\n\n') });
              }}
            >
              {t('common.edit')}
            </Button>
            <Button
              disabled={busy}
              status='danger'
              onClick={() => {
                setFailed(false);
                setDeleting(project);
              }}
            >
              {t('common.delete')}
            </Button>
          </li>
        ))}
      </ul>
      {draft && (
        <Modal
          visible
          title={t(draft.id ? 'common.edit' : 'common.add')}
          okText={t('common.save')}
          cancelText={t('common.cancel')}
          confirmLoading={busy}
          onOk={save}
          onCancel={() => {
            if (!busy) {
              setDraft(undefined);
              setFailed(false);
            }
          }}
          okButtonProps={{ disabled: !draft.name.trim() || !draft.backend.trim() || !draft.roots.length }}
        >
          <div className='flex flex-col gap-12px'>
            {failed && <Alert type='error' content={t('common.loadFailed')} />}
            <label>
              {t('team.organization.projectName')}
              <Input value={draft.name} disabled={busy} onChange={(name) => setDraft({ ...draft, name })} />
            </label>
            <div>
              {t('common.folder')}
              <ul>
                {draft.roots.map((root) => (
                  <li key={root.id} className='flex items-center gap-8px break-all'>
                    <span>{root.path}</span>
                    <Button
                      disabled={busy}
                      size='small'
                      onClick={() => setDraft({ ...draft, roots: draft.roots.filter(({ id }) => id !== root.id) })}
                    >
                      {t('common.remove')}
                    </Button>
                  </li>
                ))}
              </ul>
              {!busy && (
                <WorkspaceFolderSelect
                  placeholder={t('cron.page.form.selectFolder')}
                  recentLabel={t('team.create.recentLabel')}
                  chooseDifferentLabel={t('team.create.chooseDifferentFolder')}
                  menuZIndex={10020}
                  onChange={(path) => {
                    if (!path) return;
                    setDraft((current) =>
                      current && !current.roots.some((root) => root.path === path)
                        ? { ...current, roots: [...current.roots, { id: crypto.randomUUID(), path }] }
                        : current
                    );
                  }}
                />
              )}
            </div>
            <label>
              {t('cron.detail.instructions')}
              <Input.TextArea
                value={draft.instructions}
                disabled={busy}
                onChange={(instructions) => setDraft({ ...draft, instructions })}
              />
            </label>
            <fieldset className='flex flex-col gap-8px'>
              <legend>{t('conversation.mcp.status.unsupported')}</legend>
              <label>
                {t('settings.assistantEngineSection')}
                <Input value={draft.backend} disabled={busy} onChange={(backend) => setDraft({ ...draft, backend })} />
              </label>
              <label>
                {t('common.model')}
                <Input
                  value={draft.model ?? ''}
                  disabled={busy}
                  onChange={(model) => setDraft({ ...draft, model: model.trim() ? model : null })}
                />
              </label>
              <label>
                {t('settings.assistantDefaultPermissionLabel')}
                <Input
                  value={draft.permissionMode ?? ''}
                  disabled={busy}
                  onChange={(permissionMode) =>
                    setDraft({ ...draft, permissionMode: permissionMode.trim() ? permissionMode : null })
                  }
                />
              </label>
            </fieldset>
          </div>
        </Modal>
      )}
      {deleting && (
        <Modal
          visible
          title={t('common.delete')}
          okText={t('common.delete')}
          cancelText={t('common.cancel')}
          confirmLoading={busy}
          onOk={remove}
          onCancel={() => {
            if (!busy) {
              setDeleting(undefined);
              setFailed(false);
            }
          }}
        >
          {failed && <Alert type='error' content={t('common.loadFailed')} />}
          {deleting.name}
        </Modal>
      )}
    </main>
  );
}
