/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Empty, Input, Message, Modal, Select, Tag } from '@arco-design/web-react';
import { Code, FolderOpen, Plus, Refresh, Send, ShareTwo } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { KnowledgeRepo, KnowledgeRepoProgress } from '@/common/types/knowledgeRepo';
import type { OrgAgentMember, OrgTeamNode } from '@/types/organization';
import { useOrgStore } from '../store/useOrgStore';
import styles from '../commandCenter/CommandCenter.module.css';

function deriveRepoName(gitUrl: string): string {
  const cleaned = gitUrl
    .trim()
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  const lastSegment = cleaned.split('/').filter(Boolean).pop();
  return lastSegment || 'repo-team';
}

function flattenTeams(teams: OrgTeamNode[]): OrgTeamNode[] {
  const out: OrgTeamNode[] = [];
  for (const team of teams) {
    out.push(team);
    if (team.subTeams?.length) {
      out.push(...flattenTeams(team.subTeams));
    }
  }
  return out;
}

export const OrgRdFactoryView: React.FC = () => {
  const { t } = useTranslation();
  const { hierarchy, members } = useOrgStore();

  const [repos, setRepos] = useState<KnowledgeRepo[]>([]);
  const [loading, setLoading] = useState(false);
  const [repoUrlsInput, setRepoUrlsInput] = useState('');
  const [repoRef, setRepoRef] = useState('');
  const [ingesting, setIngesting] = useState(false);
  const [progressByRepo, setProgressByRepo] = useState<Record<string, KnowledgeRepoProgress>>({});

  // Auto-select an R&D department if present, otherwise first department
  const defaultRdDeptId = useMemo(() => {
    const rdMatch = hierarchy.departments.find((d) => /r\s*&\s*d|research/i.test(d.name));
    return rdMatch?.id ?? hierarchy.departments[0]?.id ?? '';
  }, [hierarchy.departments]);

  const [selectedRdDeptId, setSelectedRdDeptId] = useState<string>(defaultRdDeptId);

  useEffect(() => {
    if (!selectedRdDeptId && defaultRdDeptId) {
      setSelectedRdDeptId(defaultRdDeptId);
    }
  }, [defaultRdDeptId, selectedRdDeptId]);

  // Borrow modal state
  const [borrowRepo, setBorrowRepo] = useState<KnowledgeRepo | null>(null);
  const [borrowMode, setBorrowMode] = useState<'skills' | 'hire'>('skills');
  const [targetTeamId, setTargetTeamId] = useState<string>('');
  const [sourceMemberId, setSourceMemberId] = useState<string>('');
  const [borrowing, setBorrowing] = useState(false);

  // Ask R&D modal state
  const [askRepo, setAskRepo] = useState<KnowledgeRepo | null>(null);
  const [askPrompt, setAskPrompt] = useState('');
  const [asking, setAsking] = useState(false);

  const allTeams = useMemo(() => {
    const list: Array<{ team: OrgTeamNode; deptId: string; deptName: string }> = [];
    for (const dept of hierarchy.departments) {
      for (const team of flattenTeams(dept.teams)) {
        list.push({ team, deptId: dept.id, deptName: dept.name });
      }
    }
    return list;
  }, [hierarchy.departments]);

  const rdMembers = useMemo(() => {
    const rdDept = hierarchy.departments.find((d) => d.id === selectedRdDeptId);
    if (!rdDept) return members;
    const found: OrgAgentMember[] = [];
    const seen = new Set<string>();
    const add = (m?: OrgAgentMember | null) => {
      if (m && !seen.has(m.id)) {
        seen.add(m.id);
        found.push(m);
      }
    };
    for (const team of flattenTeams(rdDept.teams)) {
      add(team.teamLeadAgent);
      add(team.hrCoordinatorAgent);
      for (const s of team.specialistMembers) add(s);
    }
    for (const m of members) {
      if (m.departmentId === rdDept.id) add(m);
    }
    return found.length > 0 ? found : members;
  }, [hierarchy.departments, members, selectedRdDeptId]);

  const loadRepos = useCallback(async () => {
    setLoading(true);
    try {
      const list = await ipcBridge.knowledgeRepo.list();
      setRepos(Array.isArray(list) ? list : []);
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRepos();
    const unsub = ipcBridge.knowledgeRepo.onProgress((progress) => {
      setProgressByRepo((prev) => ({ ...prev, [progress.repoId]: progress }));
      if (progress.phase === 'completed' || progress.phase === 'error') {
        void loadRepos();
      }
    });
    return () => {
      unsub();
    };
  }, [loadRepos]);

  const handleIngestRepos = async () => {
    const urls = repoUrlsInput
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (urls.length === 0) {
      Message.warning(
        t('team.organization.rdFactory.enterUrls', { defaultValue: 'Enter at least one GitHub repository URL.' })
      );
      return;
    }
    if (!selectedRdDeptId) {
      Message.warning(
        t('team.organization.rdFactory.selectDept', { defaultValue: 'Create or select an R&D department first.' })
      );
      return;
    }

    setIngesting(true);
    let attachedCount = 0;
    try {
      for (const gitUrl of urls) {
        const name = deriveRepoName(gitUrl);
        const added = await ipcBridge.knowledgeRepo.add({
          name,
          gitUrl,
          ref: repoRef.trim() || undefined,
        });
        if (added?.cachePath) {
          await ipcBridge.org.executeStateTool('attach_repo_team', {
            repo_url: gitUrl,
            department_id: selectedRdDeptId,
            name,
            folder: added.cachePath,
            checkout_path: added.cachePath,
          });
          attachedCount += 1;
        }
      }
      setRepoUrlsInput('');
      setRepoRef('');
      await loadRepos();
      Message.success(
        t('team.organization.rdFactory.ingestSuccess', {
          count: attachedCount,
          defaultValue: `Ingested ${attachedCount} repository team(s) into R&D.`,
        })
      );
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setIngesting(false);
    }
  };

  const handleSyncRepo = async (repoId: string) => {
    try {
      await ipcBridge.knowledgeRepo.syncRepo(repoId);
      await loadRepos();
      Message.success(t('team.organization.rdFactory.synced', { defaultValue: 'Repository synced.' }));
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleBorrowSubmit = async () => {
    if (!borrowRepo || !targetTeamId) return;
    setBorrowing(true);
    try {
      if (borrowMode === 'hire') {
        if (!sourceMemberId) {
          Message.warning(
            t('team.organization.rdFactory.selectSourceMember', {
              defaultValue: 'Select an R&D teammate to hire into the destination team.',
            })
          );
          return;
        }
        await ipcBridge.org.executeStateTool('hire_into_team', {
          source_member_id: sourceMemberId,
          team_id: targetTeamId,
          preview: false,
        });
        Message.success(
          t('team.organization.rdFactory.hireSuccess', {
            defaultValue: 'Independent specialist copy hired into destination team.',
          })
        );
      } else {
        const targetEntry = allTeams.find((entry) => entry.team.id === targetTeamId);
        if (!targetEntry) {
          throw new Error('Destination team not found.');
        }
        const teamMembers = [
          targetEntry.team.teamLeadAgent,
          ...(targetEntry.team.hrCoordinatorAgent ? [targetEntry.team.hrCoordinatorAgent] : []),
          ...targetEntry.team.specialistMembers,
        ].filter(Boolean);

        for (const member of teamMembers) {
          const memberKey = `org:${member.id}`;
          const existing = await ipcBridge.knowledgeRepo.getAssignment(memberKey);
          const repoIds = Array.from(new Set([...(existing?.repoIds || []), borrowRepo.id]));
          await ipcBridge.knowledgeRepo.setAssignment({
            memberKey,
            assignment: {
              repoIds,
              whenToUseHint: existing?.whenToUseHint || `Borrowed from R&D repo: ${borrowRepo.name}`,
            },
            workspacePath: targetEntry.team.workspacePath || undefined,
          });
        }
        Message.success(
          t('team.organization.rdFactory.borrowSkillsSuccess', {
            team: targetEntry.team.name,
            defaultValue: `Shared "${borrowRepo.name}" skills with ${targetEntry.team.name}.`,
          })
        );
      }
      setBorrowRepo(null);
      setTargetTeamId('');
      setSourceMemberId('');
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBorrowing(false);
    }
  };

  const handleAskRdSubmit = async () => {
    if (!askRepo || !askPrompt.trim()) return;
    setAsking(true);
    try {
      await ipcBridge.org.executeStateTool('ask_repo_team', {
        request: askPrompt.trim(),
        target_path: askRepo.cachePath,
      });
      Message.success(
        t('team.organization.rdFactory.askDispatched', { defaultValue: 'Request dispatched to R&D repo team.' })
      );
      setAskRepo(null);
      setAskPrompt('');
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setAsking(false);
    }
  };

  return (
    <div className='flex flex-col gap-16px'>
      <div className={styles.card}>
        <div className={styles.sectionHeader}>
          <div className={styles.sectionTitle}>
            <Code size={16} />
            <span>{t('team.organization.rdFactory.title', { defaultValue: 'R&D GitHub Repo-to-Skill Factory' })}</span>
          </div>
          <div className='flex items-center gap-8px'>
            <Button
              size='mini'
              icon={<FolderOpen size={13} />}
              onClick={() => void ipcBridge.knowledgeRepo.openFolder()}
            >
              {t('team.organization.rdFactory.openReposFolder', { defaultValue: 'Open R&D Folder' })}
            </Button>
            <Button size='mini' icon={<Refresh size={13} />} loading={loading} onClick={() => void loadRepos()}>
              {t('common.refresh', { defaultValue: 'Refresh' })}
            </Button>
          </div>
        </div>

        <div className='text-xs text-t-secondary mb-8px'>
          {t('team.organization.rdFactory.description', {
            defaultValue:
              'Paste one or more GitHub repository URLs (one per line). R&D clones each repo into its own folder, extracts its skills & rules, attaches an R&D repo team, and lets any other department borrow those skills or hire specialists.',
          })}
        </div>

        <div className='flex flex-col gap-8px'>
          <div className='flex items-center gap-8px flex-wrap'>
            <Select
              size='small'
              style={{ width: 240 }}
              value={selectedRdDeptId}
              onChange={(val) => setSelectedRdDeptId(String(val))}
              placeholder={t('team.organization.rdFactory.selectDept', { defaultValue: 'Select R&D department' })}
            >
              {hierarchy.departments.map((dept) => (
                <Select.Option key={dept.id} value={dept.id}>
                  {dept.name}
                </Select.Option>
              ))}
            </Select>
            <Input
              size='small'
              style={{ width: 180 }}
              value={repoRef}
              onChange={setRepoRef}
              placeholder={t('team.organization.rdFactory.branchPlaceholder', {
                defaultValue: 'Branch / tag (default: main)',
              })}
            />
          </div>

          <Input.TextArea
            value={repoUrlsInput}
            onChange={setRepoUrlsInput}
            rows={3}
            placeholder={t('team.organization.rdFactory.urlsPlaceholder', {
              defaultValue: 'https://github.com/org/repo-one\nhttps://github.com/org/repo-two',
            })}
          />

          <div className='flex justify-end'>
            <Button
              size='small'
              type='primary'
              icon={<Plus size={13} />}
              loading={ingesting}
              disabled={!repoUrlsInput.trim() || !selectedRdDeptId}
              onClick={() => void handleIngestRepos()}
            >
              {t('team.organization.rdFactory.ingestAction', {
                defaultValue: 'Ingest Repos & Build Skills/Teams',
              })}
            </Button>
          </div>
        </div>
      </div>

      {repos.length === 0 ? (
        <Empty
          description={t('team.organization.rdFactory.empty', {
            defaultValue: 'No R&D GitHub repositories ingested yet.',
          })}
        />
      ) : (
        <div className={styles.grid2}>
          {repos.map((repo) => {
            const progress = progressByRepo[repo.id];
            const skills = repo.manifest?.onDemandSkills || [];
            const rulesCount = repo.manifest?.alwaysOnRules?.length || 0;

            return (
              <div key={repo.id} className={styles.card}>
                <div className='flex items-start justify-between gap-8px'>
                  <div className='min-w-0'>
                    <div className='text-base font-semibold truncate'>{repo.name}</div>
                    <div className='text-xs text-t-tertiary truncate'>{repo.gitUrl}</div>
                  </div>
                  <Tag size='small' color={repo.syncStatus === 'ready' ? 'green' : 'arcoblue'}>
                    {progress ? `${progress.phase} ${progress.percent}%` : repo.syncStatus}
                  </Tag>
                </div>

                {repo.cachePath && (
                  <div className='text-xs text-t-tertiary flex items-center gap-4px truncate'>
                    <FolderOpen size={12} />
                    <span className='truncate'>{repo.cachePath}</span>
                  </div>
                )}

                <div className='flex items-center gap-6px flex-wrap text-xs'>
                  <Tag size='small'>{rulesCount} rules</Tag>
                  <Tag size='small' color='purple'>
                    {skills.length} skills
                  </Tag>
                  {skills.slice(0, 5).map((skill) => (
                    <Tag key={skill.id} size='small' color='arcoblue'>
                      {skill.name}
                    </Tag>
                  ))}
                  {skills.length > 5 && <Tag size='small'>+{skills.length - 5} more</Tag>}
                </div>

                <div className='flex items-center justify-between gap-6px pt-6px border-t border-[var(--color-border-1)] flex-wrap'>
                  <Button size='mini' icon={<Refresh size={12} />} onClick={() => void handleSyncRepo(repo.id)}>
                    {t('team.organization.rdFactory.sync', { defaultValue: 'Sync' })}
                  </Button>
                  <div className='flex items-center gap-6px'>
                    <Button
                      size='mini'
                      icon={<Send size={12} />}
                      onClick={() => {
                        setAskRepo(repo);
                        setAskPrompt('');
                      }}
                    >
                      {t('team.organization.rdFactory.askRd', { defaultValue: 'Ask R&D' })}
                    </Button>
                    <Button
                      size='mini'
                      type='primary'
                      icon={<ShareTwo size={12} />}
                      onClick={() => {
                        setBorrowRepo(repo);
                        setBorrowMode('skills');
                        setTargetTeamId(allTeams[0]?.team.id ?? '');
                        setSourceMemberId(rdMembers[0]?.id ?? '');
                      }}
                    >
                      {t('team.organization.rdFactory.borrowAction', { defaultValue: 'Borrow to Dept/Team' })}
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal
        visible={Boolean(borrowRepo)}
        title={
          borrowRepo
            ? `${t('team.organization.rdFactory.borrowAction', { defaultValue: 'Borrow to Dept/Team' })} — ${borrowRepo.name}`
            : ''
        }
        confirmLoading={borrowing}
        onOk={() => void handleBorrowSubmit()}
        onCancel={() => setBorrowRepo(null)}
        okButtonProps={{ disabled: !targetTeamId || (borrowMode === 'hire' && !sourceMemberId) }}
      >
        <div className='flex flex-col gap-10px'>
          <div>
            <div className='text-xs text-t-secondary mb-4px'>
              {t('team.organization.rdFactory.borrowModeLabel', { defaultValue: 'How to borrow' })}
            </div>
            <Select value={borrowMode} onChange={(val) => setBorrowMode(val as 'skills' | 'hire')}>
              <Select.Option value='skills'>
                {t('team.organization.rdFactory.borrowSkillsOption', {
                  defaultValue: 'Share repo skills & rules with destination team',
                })}
              </Select.Option>
              <Select.Option value='hire'>
                {t('team.organization.rdFactory.hireSpecialistOption', {
                  defaultValue: 'Hire independent copy of an R&D teammate into destination team',
                })}
              </Select.Option>
            </Select>
          </div>

          {borrowMode === 'hire' && (
            <div>
              <div className='text-xs text-t-secondary mb-4px'>
                {t('team.organization.rdFactory.sourceMemberLabel', { defaultValue: 'R&D Teammate to Copy' })}
              </div>
              <Select value={sourceMemberId} onChange={(val) => setSourceMemberId(String(val))}>
                {rdMembers.map((member) => (
                  <Select.Option key={member.id} value={member.id}>
                    {member.name} ({member.role})
                  </Select.Option>
                ))}
              </Select>
            </div>
          )}

          <div>
            <div className='text-xs text-t-secondary mb-4px'>
              {t('team.organization.rdFactory.destinationTeamLabel', {
                defaultValue: 'Destination Team (e.g. YouTube / App / Social)',
              })}
            </div>
            <Select value={targetTeamId} onChange={(val) => setTargetTeamId(String(val))}>
              {allTeams.map(({ team, deptName }) => (
                <Select.Option key={team.id} value={team.id}>
                  {team.name} ({deptName})
                </Select.Option>
              ))}
            </Select>
          </div>
        </div>
      </Modal>

      <Modal
        visible={Boolean(askRepo)}
        title={
          askRepo ? `${t('team.organization.rdFactory.askRd', { defaultValue: 'Ask R&D' })} — ${askRepo.name}` : ''
        }
        confirmLoading={asking}
        onOk={() => void handleAskRdSubmit()}
        onCancel={() => setAskRepo(null)}
        okButtonProps={{ disabled: !askPrompt.trim() }}
      >
        <Input.TextArea
          value={askPrompt}
          onChange={setAskPrompt}
          rows={4}
          placeholder={t('team.organization.rdFactory.askPlaceholder', {
            defaultValue: 'Describe what you want the R&D repo team to inspect, build, or extract...',
          })}
          autoFocus
        />
      </Modal>
    </div>
  );
};
