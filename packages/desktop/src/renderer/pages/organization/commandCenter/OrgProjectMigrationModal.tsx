import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Modal, Radio, Select, Space, Spin } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { OrgProject } from '@/types/organization';
import { useOrgStore } from '../store/useOrgStore';

type MigrationPreview = {
  conversationsToMigrate: number;
  directivesToMigrate: number;
  folderConflict: string | null;
  projectFolderPath: string | null;
  existingTeamRootPath: string | null;
};

type FolderReviewChoice = 'project' | 'existing';

type OrgProjectMigrationModalProps = {
  project: OrgProject | null;
  onClose: () => void;
};

/**
 * Preview → explicit review → apply flow for migrating an organization project into a team.
 * Conflicting/ambiguous folder roots stay blocked until an explicit reviewed choice is made.
 */
export const OrgProjectMigrationModal: React.FC<OrgProjectMigrationModalProps> = ({ project, onClose }) => {
  const { t } = useTranslation();
  const { hierarchy } = useOrgStore();

  const [teamId, setTeamId] = useState<string | undefined>(undefined);
  const [preview, setPreview] = useState<MigrationPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [reviewChoice, setReviewChoice] = useState<FolderReviewChoice | undefined>(undefined);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const teamOptions = useMemo(
    () =>
      hierarchy.departments.flatMap((dept) =>
        dept.teams.map((team) => ({ label: `${dept.name} · ${team.name}`, value: team.id }))
      ),
    [hierarchy.departments]
  );

  useEffect(() => {
    setTeamId(undefined);
    setPreview(null);
    setReviewChoice(undefined);
    setResult(null);
  }, [project?.id]);

  useEffect(() => {
    if (!project || !teamId) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void window.electronAPI?.orgTeamMigrationPreview?.({ projectId: project.id, teamId }).then((res) => {
      if (cancelled) return;
      setPreview(res ?? null);
      setReviewChoice(undefined);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [project, teamId]);

  const conflict = preview?.folderConflict ?? null;
  const canApply = Boolean(project && teamId) && !loading && (!conflict || Boolean(reviewChoice));

  const handleApply = async () => {
    if (!project || !teamId) return;
    setLoading(true);
    const folderReview =
      conflict && reviewChoice === 'existing'
        ? { acceptExistingTeamRoot: true }
        : conflict && reviewChoice === 'project'
          ? { useProjectFolder: true }
          : undefined;
    const res = (await window.electronAPI?.orgTeamMigrationMigrate?.({
      projectId: project.id,
      teamId,
      options: folderReview ? { folderReview } : undefined,
    })) as { success?: boolean; error?: string } | undefined;
    setLoading(false);
    setResult(
      res?.success
        ? { ok: true, message: t('team.organization.migration.success', { defaultValue: 'Migration completed.' }) }
        : {
            ok: false,
            message:
              res?.error ||
              t('team.organization.migration.failed', { defaultValue: 'Migration could not be completed.' }),
          }
    );
  };

  return (
    <Modal
      visible={Boolean(project)}
      title={t('team.organization.migration.title', { defaultValue: 'Migrate project to team' })}
      onCancel={onClose}
      footer={null}
      style={{ width: 520 }}
    >
      <Space direction='vertical' style={{ width: '100%' }} size={12}>
        <Select
          placeholder={t('team.organization.migration.selectTeam', { defaultValue: 'Select destination team' })}
          options={teamOptions}
          value={teamId}
          onChange={(value) => setTeamId(value as string)}
          style={{ width: '100%' }}
        />
        <Spin loading={loading} style={{ width: '100%' }}>
          {preview && (
            <Space direction='vertical' style={{ width: '100%' }} size={8}>
              <div className='text-xs text-t-secondary'>
                {t('team.organization.migration.previewCounts', {
                  defaultValue: '{{conversations}} conversations, {{directives}} directives will be migrated',
                  conversations: preview.conversationsToMigrate,
                  directives: preview.directivesToMigrate,
                })}
              </div>
              {conflict && (
                <>
                  <Alert
                    type='warning'
                    content={t('team.organization.migration.conflictTitle', {
                      defaultValue: 'Folder review required before migrating.',
                    })}
                  />
                  <div className='text-xs text-t-secondary'>{conflict}</div>
                  <Radio.Group
                    value={reviewChoice}
                    onChange={(value) => setReviewChoice(value as FolderReviewChoice)}
                    direction='vertical'
                  >
                    <Radio value='project'>
                      {t('team.organization.migration.useProjectFolder', {
                        defaultValue: 'Keep the project folder as the team folder',
                      })}
                    </Radio>
                    <Radio value='existing' disabled={!preview.existingTeamRootPath}>
                      {t('team.organization.migration.acceptExistingRoot', {
                        defaultValue: 'Accept the existing team folder without changing it',
                      })}
                    </Radio>
                  </Radio.Group>
                </>
              )}
              {result && <Alert type={result.ok ? 'success' : 'error'} content={result.message} />}
            </Space>
          )}
        </Spin>
        <Space>
          <Button onClick={onClose}>{t('team.organization.migration.cancel', { defaultValue: 'Cancel' })}</Button>
          <Button type='primary' disabled={!canApply} loading={loading} onClick={handleApply}>
            {t('team.organization.migration.confirm', { defaultValue: 'Migrate' })}
          </Button>
        </Space>
      </Space>
    </Modal>
  );
};
