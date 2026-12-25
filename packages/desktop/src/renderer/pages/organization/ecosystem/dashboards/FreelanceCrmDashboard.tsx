/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Alert, Button, Card, Empty, Input, Table, Tag } from '@arco-design/web-react';
import { Briefcase, CheckOne, Copy, Edit, Share, Shield } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { EcoFreelanceLead, EcoFreelanceProposal } from '@/common/ecosystem/types';
import { MetricCardShell } from '../charts/MetricCardShell';
import { useFreelancePipeline } from '../store';

type PipelineSummaryShape = {
  totalLeads: number;
  stageCounts: Record<string, number>;
  spotlightLead: EcoFreelanceLead | null;
  draftProposalsCount: number;
  pendingFollowupsCount: number;
  leads: EcoFreelanceLead[];
  proposals: EcoFreelanceProposal[];
};

const QUICK_REPLY_CHIPS = [
  {
    id: 'timeline',
    label: 'Confirm Timeline',
    snippet: '\n\nI can start immediately and deliver the first working milestone within 5 business days.',
  },
  {
    id: 'portfolio',
    label: 'Share Portfolio',
    snippet: '\n\nRelevant live demos & architecture case studies are ready to share on a quick 15-min call.',
  },
  {
    id: 'milestones',
    label: 'Milestone Breakdown',
    snippet:
      '\n\nProposed milestones: 1) Architecture & prototype (30%), 2) Core build + tests (50%), 3) Launch & handoff (20%).',
  },
  {
    id: 'clarify',
    label: 'Ask Clarification',
    snippet:
      '\n\nQuick question before we kick off: do you already have designs/API specs or should I include discovery in Milestone 1?',
  },
];

function formatBudget(lead: EcoFreelanceLead): string {
  if (lead.budgetMin && lead.budgetMax)
    return `${lead.currency} ${lead.budgetMin.toLocaleString()}–${lead.budgetMax.toLocaleString()}`;
  if (lead.budgetMax) return `${lead.currency} ${lead.budgetMax.toLocaleString()}`;
  if (lead.budgetMin) return `${lead.currency} ${lead.budgetMin.toLocaleString()}+`;
  return 'TBD';
}

export const FreelanceCrmDashboard: React.FC = () => {
  const { t } = useTranslation();
  const { data, draftProposal, markProposalCopied, markProposalSubmittedByHuman } = useFreelancePipeline();
  const summary = data as PipelineSummaryShape | null;

  const leads = useMemo(() => summary?.leads ?? [], [summary]);
  const proposals = useMemo(() => summary?.proposals ?? [], [summary]);

  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [customDraftText, setCustomDraftText] = useState<string | null>(null);
  const [drafting, setDrafting] = useState<boolean>(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const activeLead = useMemo(() => {
    if (selectedLeadId) {
      const found = leads.find((l) => l.id === selectedLeadId);
      if (found) return found;
    }
    return summary?.spotlightLead ?? leads[0] ?? null;
  }, [leads, selectedLeadId, summary]);

  const activeProposal = useMemo(() => {
    if (!activeLead) return null;
    return proposals.find((p) => p.leadId === activeLead.id) ?? null;
  }, [activeLead, proposals]);

  const paperText =
    customDraftText !== null
      ? customDraftText
      : (activeProposal?.coverLetterMd ??
        (activeLead
          ? `Hi there,\n\nI saw your project "${activeLead.title}" and would love to help ship a clean, tested solution.\n\nClick "Draft AI Proposal" or a Quick-Reply chip below to tailor this letter before manually submitting.`
          : ''));

  const handleDraftProposal = async (lead: EcoFreelanceLead): Promise<void> => {
    setDrafting(true);
    setActionNotice(null);
    try {
      const res = await draftProposal({
        leadId: lead.id,
        bidAmount: lead.budgetMax ?? lead.budgetMin ?? null,
        currency: lead.currency,
      });
      if (res.success) {
        setCustomDraftText(null);
        setActionNotice(
          t('ecosystem.freelance.draftReady', {
            defaultValue: 'AI proposal draft ready. Review, copy, and submit manually on the job platform.',
          })
        );
      }
    } finally {
      setDrafting(false);
    }
  };

  const handleCopyAndOpen = async (lead: EcoFreelanceLead, proposal?: EcoFreelanceProposal | null): Promise<void> => {
    const textToCopy = customDraftText ?? proposal?.coverLetterMd ?? paperText;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText && textToCopy) {
      await navigator.clipboard.writeText(textToCopy).catch((): void => undefined);
    }
    if (proposal) {
      await markProposalCopied(proposal.id);
    }
    if (lead.sourceUrl && typeof window !== 'undefined' && window.open) {
      window.open(lead.sourceUrl, '_blank', 'noopener,noreferrer');
    }
    setActionNotice(
      t('ecosystem.freelance.copiedOpened', {
        defaultValue: 'Proposal copied to clipboard & job URL opened for manual human submission.',
      })
    );
  };

  const handleMarkSubmitted = async (): Promise<void> => {
    if (!activeProposal) return;
    await markProposalSubmittedByHuman(activeProposal.id, true);
    setActionNotice(
      t('ecosystem.freelance.markedSubmitted', {
        defaultValue: 'Recorded manual human submission in CRM.',
      })
    );
  };

  const columns = [
    {
      title: t('ecosystem.freelance.colScore', { defaultValue: 'Fit' }),
      dataIndex: 'matchScore',
      width: 68,
      render: (score: number | null) => (
        <Tag size='small' color={(score ?? 0) >= 80 ? 'green' : (score ?? 0) >= 60 ? 'arcoblue' : 'gray'}>
          {score ?? '--'}
        </Tag>
      ),
    },
    {
      title: t('ecosystem.freelance.colLead', { defaultValue: 'Opportunity' }),
      dataIndex: 'title',
      render: (title: string, record: EcoFreelanceLead) => (
        <div className='flex flex-col'>
          <span className='text-xs font-semibold text-t-primary'>{title}</span>
          <span className='text-[11px] text-t-tertiary capitalize'>
            {record.platform} · {formatBudget(record)}
          </span>
        </div>
      ),
    },
    {
      title: t('ecosystem.freelance.colStage', { defaultValue: 'Stage' }),
      dataIndex: 'stage',
      width: 130,
      render: (stage: string) => (
        <Tag size='small' color={stage === 'won' ? 'green' : stage === 'proposal_drafted' ? 'arcoblue' : 'gray'}>
          {stage.replace('_', ' ')}
        </Tag>
      ),
    },
    {
      title: t('ecosystem.freelance.colActions', { defaultValue: 'Human Workflow' }),
      dataIndex: 'id',
      width: 220,
      render: (_id: string, record: EcoFreelanceLead) => {
        const prop = proposals.find((p) => p.leadId === record.id) ?? null;
        return (
          <div className='flex items-center gap-1.5'>
            <Button
              size='mini'
              type='secondary'
              onClick={() => {
                setSelectedLeadId(record.id);
                setCustomDraftText(null);
              }}
            >
              {t('ecosystem.freelance.preview', { defaultValue: 'Preview' })}
            </Button>
            <Button
              size='mini'
              type='primary'
              icon={<Copy size={11} />}
              onClick={() => void handleCopyAndOpen(record, prop)}
            >
              {t('ecosystem.freelance.copyAndOpenShort', { defaultValue: 'Copy & Open' })}
            </Button>
          </div>
        );
      },
    },
  ];

  return (
    <div className='flex flex-col gap-4 w-full'>
      {/* Header + Green-Zone Compliance Tag */}
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div className='flex items-center gap-2'>
          <Briefcase size={18} className='text-primary' />
          <div>
            <h2 className='text-base font-bold text-t-primary m-0'>
              {t('ecosystem.freelance.title', { defaultValue: 'Freelance Green-Zone CRM' })}
            </h2>
            <p className='text-xs text-t-secondary m-0'>
              {t('ecosystem.freelance.subtitle', {
                defaultValue: 'Scored leads from official APIs & email alerts with human-in-the-loop proposal handoff.',
              })}
            </p>
          </div>
        </div>

        <Tag color='green' icon={<Shield size={12} />}>
          {t('ecosystem.freelance.greenZoneBadge', {
            defaultValue: 'Green-Zone Compliant · Human Submission Only (Zero Auto-Bidding)',
          })}
        </Tag>
      </div>

      {actionNotice && <Alert type='success' content={actionNotice} closable onClose={() => setActionNotice(null)} />}

      {/* Active Deal Spotlight + Side-by-Side Live Proposal Paper Preview Pane */}
      <div className='grid grid-cols-1 lg:grid-cols-12 gap-4'>
        <div className='lg:col-span-5'>
          <MetricCardShell
            title={t('ecosystem.freelance.spotlightTitle', { defaultValue: 'Active Deal Spotlight' })}
            icon={<Briefcase size={15} />}
            verdict={
              activeLead
                ? `${activeLead.platform.toUpperCase()} · Match ${activeLead.matchScore ?? '--'}/100 · Budget ${formatBudget(activeLead)}`
                : undefined
            }
            provenance={{
              sourceLabel: 'Official Freelancer API & Gmail Job Alerts',
              status: leads.length > 0 ? 'live' : 'unconnected',
            }}
          >
            {activeLead ? (
              <div className='flex flex-col gap-3'>
                <div>
                  <div className='text-sm font-bold text-t-primary'>{activeLead.title}</div>
                  <div className='flex flex-wrap items-center gap-1.5 mt-1.5'>
                    <Tag size='small' color='arcoblue'>
                      {activeLead.platform}
                    </Tag>
                    <Tag size='small'>{activeLead.stage.replace('_', ' ')}</Tag>
                    <Tag size='small' color='green'>
                      {formatBudget(activeLead)}
                    </Tag>
                  </div>
                </div>

                <div className='flex flex-wrap gap-2'>
                  <Button
                    type='outline'
                    size='small'
                    icon={<Edit size={13} />}
                    loading={drafting}
                    onClick={() => void handleDraftProposal(activeLead)}
                  >
                    {t('ecosystem.freelance.draftAiProposal', { defaultValue: 'Draft AI Proposal' })}
                  </Button>
                  <Button
                    type='primary'
                    size='small'
                    icon={<Copy size={13} />}
                    onClick={() => void handleCopyAndOpen(activeLead, activeProposal)}
                  >
                    {t('ecosystem.freelance.copyProposalAndOpenJob', { defaultValue: 'Copy Proposal & Open Job' })}
                  </Button>
                </div>

                {activeProposal && activeProposal.status !== 'submitted' && (
                  <Button
                    type='secondary'
                    size='small'
                    icon={<CheckOne size={13} />}
                    onClick={() => void handleMarkSubmitted()}
                  >
                    {t('ecosystem.freelance.markSubmittedByHuman', { defaultValue: 'Mark Submitted by Me' })}
                  </Button>
                )}

                <div className='flex flex-col gap-1.5 pt-2 border-t border-b-light'>
                  <span className='text-[11px] font-medium text-t-tertiary'>
                    {t('ecosystem.freelance.quickReplies', { defaultValue: '1-Click Quick-Reply Chips' })}
                  </span>
                  <div className='flex flex-wrap gap-1.5'>
                    {QUICK_REPLY_CHIPS.map((chip) => (
                      <Button
                        key={chip.id}
                        size='mini'
                        type='secondary'
                        onClick={() => setCustomDraftText(`${paperText}${chip.snippet}`)}
                      >
                        + {chip.label}
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <Empty
                description={t('ecosystem.freelance.noSpotlight', {
                  defaultValue: 'No freelance leads captured yet. Connect Freelancer API or Gmail job alerts.',
                })}
              />
            )}
          </MetricCardShell>
        </div>

        {/* Live Proposal Paper Preview Pane (#13) */}
        <div className='lg:col-span-7'>
          <MetricCardShell
            title={t('ecosystem.freelance.paperTitle', { defaultValue: 'Live Proposal Paper Preview' })}
            icon={<Share size={15} />}
            headerExtra={
              activeProposal ? (
                <Tag size='small' color={activeProposal.status === 'submitted' ? 'green' : 'orangered'}>
                  v{activeProposal.version} · {activeProposal.status}
                </Tag>
              ) : null
            }
            provenance={{
              sourceLabel: 'Human-Approved Proposal Sandbox (Never Auto-Submitted)',
              status: activeLead ? 'live' : 'unconnected',
            }}
          >
            {activeLead ? (
              <div className='flex flex-col gap-2.5'>
                <Input.TextArea
                  value={paperText}
                  onChange={setCustomDraftText}
                  autoSize={{ minRows: 7, maxRows: 12 }}
                  placeholder={t('ecosystem.freelance.paperPlaceholder', {
                    defaultValue:
                      'Edit your tailored cover letter here before copying and submitting on the job page...',
                  })}
                />
                <div className='flex items-center justify-between text-[11px] text-t-tertiary'>
                  <span>
                    {t('ecosystem.freelance.manualSubmissionHint', {
                      defaultValue: 'ToS-safe workflow: AionUi drafts & scores, you paste and click Submit.',
                    })}
                  </span>
                  <span>{paperText.length} chars</span>
                </div>
              </div>
            ) : (
              <Card bordered={false} className='bg-2 rounded-lg'>
                <Empty
                  description={t('ecosystem.freelance.selectLeadForPaper', {
                    defaultValue: 'Select any scored lead to preview and refine its proposal.',
                  })}
                />
              </Card>
            )}
          </MetricCardShell>
        </div>
      </div>

      {/* Scored Leads Table */}
      <MetricCardShell
        title={`${t('ecosystem.freelance.leadsTableTitle', { defaultValue: 'Scored Pipeline Leads' })} (${leads.length})`}
        provenance={{
          sourceLabel: 'SQLite Freelance Green-Zone CRM',
          status: leads.length > 0 ? 'live' : 'unconnected',
        }}
      >
        <Table
          size='small'
          rowKey='id'
          columns={columns}
          data={leads}
          pagination={{ pageSize: 6, hideOnSinglePage: true }}
          noDataElement={
            <Empty
              description={t('ecosystem.freelance.noLeads', {
                defaultValue: 'No leads yet — connect Freelancer.com API or Gmail job alert parsing.',
              })}
            />
          }
        />
      </MetricCardShell>
    </div>
  );
};
