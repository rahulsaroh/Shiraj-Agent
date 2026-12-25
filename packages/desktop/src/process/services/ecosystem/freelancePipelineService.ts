/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  EcoFreelanceLead,
  EcoFreelanceLeadStage,
  EcoFreelanceProposal,
  ExecutionOwner,
} from '@/common/ecosystem/types';
import { EcosystemRepository } from './ecosystemRepository';

export type FreelanceScoringProfile = {
  minBudgetUsd?: number;
  skills?: string[];
  preferredPlatforms?: string[];
  weeklyCapacityHours?: number;
  currentCommittedHours?: number;
};

export type GreenZoneProposalWorkflowStatus = 'draft' | 'copied' | 'submitted_by_human';

export type DraftProposalResult = {
  proposal: EcoFreelanceProposal;
  workflowStatus: GreenZoneProposalWorkflowStatus;
  greenZoneNotice: string;
};

export type FreelancePipelineSummary = {
  totalLeads: number;
  stageCounts: Record<EcoFreelanceLeadStage, number>;
  spotlightLead: EcoFreelanceLead | null;
  draftProposalsCount: number;
  pendingFollowupsCount: number;
  leads: EcoFreelanceLead[];
  proposals: EcoFreelanceProposal[];
};

const DEFAULT_SKILLS = ['flutter', 'react', 'typescript', 'electron', 'ai', 'mobile', 'automation', 'node'];

/**
 * Deterministic 0-100 lead scoring against rate floor, skills match, platform fit, and weekly capacity.
 */
export function scoreFreelanceLead(
  lead: Pick<EcoFreelanceLead, 'title' | 'platform' | 'budgetMin' | 'budgetMax'>,
  profile: FreelanceScoringProfile = {}
): number {
  const minBudget = profile.minBudgetUsd ?? 300;
  const skills = (profile.skills && profile.skills.length ? profile.skills : DEFAULT_SKILLS).map((s) =>
    s.toLowerCase()
  );

  // 1. Budget score (up to 40 pts)
  const budget = lead.budgetMax ?? lead.budgetMin ?? 0;
  let budgetScore = 15; // unknown budget gets neutral baseline
  if (budget > 0) {
    if (budget >= minBudget * 2) budgetScore = 40;
    else if (budget >= minBudget) budgetScore = 32;
    else if (budget >= minBudget * 0.5) budgetScore = 18;
    else budgetScore = 8;
  }

  // 2. Skill alignment (up to 40 pts)
  const titleLower = lead.title.toLowerCase();
  const matchedSkills = skills.filter((skill) => titleLower.includes(skill)).length;
  const skillScore = Math.min(40, matchedSkills * 15 + (matchedSkills > 0 ? 10 : 5));

  // 3. Platform & capacity fit (up to 20 pts)
  const preferred = profile.preferredPlatforms ?? ['upwork', 'freelancer', 'direct', 'contra'];
  const platformScore = preferred.includes(lead.platform) ? 10 : 6;
  const cap = profile.weeklyCapacityHours ?? 20;
  const committed = profile.currentCommittedHours ?? 8;
  const capacityScore = committed < cap ? 10 : 3;

  return Math.max(0, Math.min(100, Math.round(budgetScore + skillScore + platformScore + capacityScore)));
}

export class FreelancePipelineService {
  private readonly customRepo?: EcosystemRepository;

  constructor(repo?: EcosystemRepository) {
    this.customRepo = repo;
  }

  private get repo(): EcosystemRepository {
    return this.customRepo ?? EcosystemRepository.getInstance();
  }

  /**
   * Upserts an incoming freelance lead with deterministic Green-Zone match scoring.
   */
  async upsertLeadWithScore(
    input: Omit<EcoFreelanceLead, 'updatedAt' | 'matchScore'> & {
      matchScore?: number | null;
      updatedAt?: number;
    },
    profile?: FreelanceScoringProfile
  ): Promise<EcoFreelanceLead> {
    const matchScore = input.matchScore ?? scoreFreelanceLead(input, profile);
    return this.repo.upsertFreelanceLead({
      ...input,
      matchScore,
      updatedAt: input.updatedAt ?? Date.now(),
    });
  }

  /**
   * Drafts a tailored proposal strictly in Green-Zone `draft` state.
   * NEVER auto-submits bids to external freelance marketplaces.
   */
  async draftProposal(input: {
    leadId: string;
    bidAmount?: number | null;
    currency?: string;
    highlights?: string[];
    customPitch?: string;
    draftedBy?: ExecutionOwner;
  }): Promise<DraftProposalResult> {
    const leads = await this.repo.listFreelanceLeads();
    const lead = leads.find((l) => l.id === input.leadId);
    if (!lead) {
      throw new Error(`Freelance lead "${input.leadId}" not found.`);
    }

    const existing = await this.repo.listFreelanceProposals(lead.id);
    const nextVersion = existing.reduce((max, p) => Math.max(max, p.version), 0) + 1;
    const bidAmount = input.bidAmount ?? lead.budgetMax ?? lead.budgetMin ?? null;
    const currency = input.currency ?? lead.currency ?? 'USD';

    const bullets =
      input.highlights && input.highlights.length > 0
        ? input.highlights.map((h) => `- ${h}`).join('\n')
        : [
            '- Production track record shipping Flutter, TypeScript, and AI-powered applications.',
            '- Milestone-driven delivery with clear architecture, tests, and clean handoff.',
            '- Fast communication and transparent weekly progress demos.',
          ].join('\n');

    const coverLetterMd =
      input.customPitch?.trim() ||
      [
        `Hi there,`,
        '',
        `I reviewed your project "${lead.title}" and can help you ship this cleanly and reliably.`,
        '',
        '### Relevant Experience',
        bullets,
        '',
        bidAmount
          ? `Proposed budget: ${currency} ${bidAmount}`
          : 'Happy to confirm exact scope and timeline on a quick call.',
        '',
        'Best regards,',
      ].join('\n');

    const proposal = await this.repo.upsertFreelanceProposal({
      id: `prop-${lead.id}-v${nextVersion}`,
      leadId: lead.id,
      version: nextVersion,
      bidAmount,
      currency,
      coverLetterMd,
      draftedBy: input.draftedBy ?? 'ai',
      status: 'draft',
      submittedAt: null,
    });

    if (lead.stage === 'lead' || lead.stage === 'qualified') {
      await this.repo.upsertFreelanceLead({
        ...lead,
        stage: 'proposal_drafted',
        updatedAt: Date.now(),
      });
    }

    return {
      proposal,
      workflowStatus: 'draft',
      greenZoneNotice:
        'Green-Zone policy: AI drafted this proposal locally. Review, copy, and submit manually on the platform.',
    };
  }

  /**
   * Marks a proposal as copied by the human owner for 1-click "Open Job & Copy Proposal" handoff.
   */
  async markProposalCopied(proposalId: string): Promise<{
    proposal: EcoFreelanceProposal;
    workflowStatus: GreenZoneProposalWorkflowStatus;
  }> {
    const proposals = await this.repo.listFreelanceProposals();
    const target = proposals.find((p) => p.id === proposalId);
    if (!target) throw new Error(`Proposal "${proposalId}" not found.`);

    const updated = await this.repo.upsertFreelanceProposal({
      ...target,
      status: 'approved',
      updatedAt: Date.now(),
    });
    return { proposal: updated, workflowStatus: 'copied' };
  }

  /**
   * Records that the human manually submitted the proposal on the external platform.
   * Strictly enforces Green-Zone compliance: rejects unattended automated submission attempts.
   */
  async markProposalSubmittedByHuman(
    proposalId: string,
    options: { confirmedByHuman: boolean; actorKind?: 'human' | 'ai' | 'system' }
  ): Promise<{
    proposal: EcoFreelanceProposal;
    workflowStatus: GreenZoneProposalWorkflowStatus;
  }> {
    if (!options.confirmedByHuman || (options.actorKind && options.actorKind !== 'human')) {
      throw new Error(
        'Green-Zone compliance violation: proposals can only be marked submitted after explicit human submission.'
      );
    }

    const proposals = await this.repo.listFreelanceProposals();
    const target = proposals.find((p) => p.id === proposalId);
    if (!target) throw new Error(`Proposal "${proposalId}" not found.`);

    const now = Date.now();
    const updated = await this.repo.upsertFreelanceProposal({
      ...target,
      status: 'submitted',
      submittedAt: now,
      updatedAt: now,
    });

    const leads = await this.repo.listFreelanceLeads();
    const lead = leads.find((l) => l.id === target.leadId);
    if (lead && (lead.stage === 'lead' || lead.stage === 'qualified' || lead.stage === 'proposal_drafted')) {
      await this.repo.upsertFreelanceLead({
        ...lead,
        stage: 'bid_sent',
        updatedAt: now,
      });
    }

    return { proposal: updated, workflowStatus: 'submitted_by_human' };
  }

  /**
   * Aggregates the Freelance Green-Zone CRM funnel, Active Deal Spotlight, and pending drafts.
   */
  async getPipelineSummary(nowMs = Date.now()): Promise<FreelancePipelineSummary> {
    const [leads, proposals] = await Promise.all([this.repo.listFreelanceLeads(), this.repo.listFreelanceProposals()]);

    const stageCounts: Record<EcoFreelanceLeadStage, number> = {
      lead: 0,
      qualified: 0,
      proposal_drafted: 0,
      bid_sent: 0,
      interview: 0,
      won: 0,
      lost: 0,
    };

    for (const lead of leads) {
      stageCounts[lead.stage] = (stageCounts[lead.stage] ?? 0) + 1;
    }

    const activeLeads = leads.filter((l) => l.stage !== 'won' && l.stage !== 'lost');
    const spotlightLead = activeLeads.toSorted((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0))[0] ?? null;

    const draftProposalsCount = proposals.filter((p) => p.status === 'draft').length;
    const pendingFollowupsCount = activeLeads.filter(
      (l) => l.nextFollowupAt !== null && l.nextFollowupAt <= nowMs
    ).length;

    return {
      totalLeads: leads.length,
      stageCounts,
      spotlightLead,
      draftProposalsCount,
      pendingFollowupsCount,
      leads,
      proposals,
    };
  }
}

export const freelancePipelineService = new FreelancePipelineService();
