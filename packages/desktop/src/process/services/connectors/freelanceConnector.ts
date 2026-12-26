/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import type { EcoFreelanceLead, EcoFreelancePlatform, EcoFreelanceProposal } from '@/common/ecosystem/types';
import { EcosystemRepository } from '../ecosystem/ecosystemRepository';
import {
  connectorCredentialVault,
  type ConnectorCredentialRecord,
  type ConnectorCredentialVault,
} from './connectorCredentialVault';
import { connectorRuntime, createConnectorHttpError, type ConnectorRuntime } from './connectorRuntime';
import { resolveGmailVaultAccessToken } from './mail/gmailTokenResolver';

const FREELANCER_API_BASE = 'https://www.freelancer.com/api/projects/0.1';
const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

/**
 * Hard compliance invariants:
 * - Strictly Green-Zone ingestion (Official Freelancer.com REST API + Gmail/IMAP job alert emails)
 * - ZERO HTML scraping, ZERO Cloudflare/CAPTCHA bypass, ZERO unattended auto-bidding!
 */
export const FREELANCE_COMPLIANCE_ZONE = 'green_zone_only' as const;
export const FREELANCE_AUTO_BID_FORBIDDEN = true as const;

export type JobAlertEmailInput = {
  id: string;
  from: string;
  subject: string;
  bodyText: string;
  receivedAt?: number;
};

export type FreelanceIngestionResult = {
  source: 'freelancer_api' | 'gmail_alerts' | 'imap_alerts';
  complianceZone: typeof FREELANCE_COMPLIANCE_ZONE;
  autoSubmitEnabled: false;
  ingestedLeads: EcoFreelanceLead[];
  dedupedCount: number;
};

export type HumanProposalHandoff = {
  proposal: EcoFreelanceProposal;
  openJobUrl: string | null;
  requiresManualSubmission: true;
  complianceNotice: string;
};

function detectPlatformFromEmail(from: string, subject: string, body: string): EcoFreelancePlatform {
  const haystack = `${from} ${subject} ${body}`.toLowerCase();
  if (haystack.includes('upwork.com') || haystack.includes('upwork')) return 'upwork';
  if (haystack.includes('freelancer.com') || haystack.includes('freelancer')) return 'freelancer';
  if (haystack.includes('fiverr.com') || haystack.includes('fiverr')) return 'fiverr';
  if (haystack.includes('peopleperhour.com')) return 'peopleperhour';
  if (haystack.includes('contra.com')) return 'contra';
  if (haystack.includes('linkedin.com')) return 'linkedin';
  return 'email';
}

function extractFirstJobUrl(body: string): string | null {
  const match = /https?:\/\/[^\s<>"')]+/i.exec(body);
  return match ? match[0].replace(/[.,;]+$/, '') : null;
}

function extractBudgetRange(text: string): { min: number | null; max: number | null; currency: string } {
  // Range pattern: "$500 - $1,500" or "$500–$1500"
  const rangeMatch = /\$\s*([\d,]+(?:\.\d+)?)\s*(?:-|–|to)\s*\$?\s*([\d,]+(?:\.\d+)?)/i.exec(text);
  if (rangeMatch) {
    const min = Number(rangeMatch[1].replace(/,/g, ''));
    const max = Number(rangeMatch[2].replace(/,/g, ''));
    return {
      min: Number.isFinite(min) ? min : null,
      max: Number.isFinite(max) ? max : null,
      currency: 'USD',
    };
  }
  const singleMatch = /\$\s*([\d,]+(?:\.\d+)?)/.exec(text);
  if (singleMatch) {
    const val = Number(singleMatch[1].replace(/,/g, ''));
    return {
      min: Number.isFinite(val) ? val : null,
      max: Number.isFinite(val) ? val : null,
      currency: 'USD',
    };
  }
  return { min: null, max: null, currency: 'USD' };
}

function scoreLeadFit(title: string, body: string, skills: string[]): number {
  if (skills.length === 0) return 60;
  const hay = `${title} ${body}`.toLowerCase();
  let hits = 0;
  for (const skill of skills) {
    if (skill.trim() && hay.includes(skill.trim().toLowerCase())) hits += 1;
  }
  return Math.min(99, 45 + Math.round((hits / skills.length) * 55));
}

function makeDedupeKey(platform: EcoFreelancePlatform, uniqueSeed: string): string {
  const hash = crypto.createHash('sha256').update(uniqueSeed.trim().toLowerCase()).digest('hex').slice(0, 16);
  return `${platform}:${hash}`;
}

/**
 * STRICT GREEN-ZONE Freelance Connector:
 * - Official Freelancer.com REST API (`/api/projects/0.1/projects/active/`)
 * - Official Gmail API / IMAP job alert email parser (Upwork, Freelancer, Fiverr, Contra, LinkedIn)
 * - Deduplicates leads into SQLite `eco_freelance_leads`
 * - Drafts AI proposals strictly for human review & manual 1-click "Open Job & Copy" submission
 * - Hard-forbids HTML scraping, CAPTCHA/Cloudflare bypass, and unattended auto-bidding.
 */
export class FreelanceConnector {
  private static instance: FreelanceConnector | null = null;
  private readonly repo: EcosystemRepository;
  private readonly runtime: ConnectorRuntime;
  private readonly vault: ConnectorCredentialVault;
  private readonly fetchImpl: typeof fetch;

  constructor(options?: {
    repo?: EcosystemRepository;
    runtime?: ConnectorRuntime;
    vault?: ConnectorCredentialVault;
    fetchImpl?: typeof fetch;
  }) {
    this.repo = options?.repo ?? EcosystemRepository.getInstance();
    this.runtime = options?.runtime ?? connectorRuntime;
    this.vault = options?.vault ?? connectorCredentialVault;
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  public static getInstance(): FreelanceConnector {
    if (!FreelanceConnector.instance) {
      FreelanceConnector.instance = new FreelanceConnector();
    }
    return FreelanceConnector.instance;
  }

  /** Runtime compliance guard: permanently blocks any unattended auto-bid/auto-submit attempt. */
  public assertNoAutoSubmit(options?: { autoSubmit?: boolean }): void {
    if (options?.autoSubmit === true) {
      throw new Error(
        'Green-Zone Compliance Violation: Unattended auto-bidding / auto-submission is strictly forbidden. Draft proposals for human review and manual submission only.'
      );
    }
  }

  private async fetchJson<T>(url: string, headers: Record<string, string>): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, { headers });
    } catch (err) {
      throw createConnectorHttpError(err instanceof Error ? err.message : String(err), { isOffline: true });
    }
    if (!res.ok) {
      const body = await res.text().catch((): string => '');
      throw createConnectorHttpError(`Freelance API error ${res.status}: ${body.slice(0, 200)}`, {
        httpStatus: res.status,
        retryAfter: res.headers?.get?.('retry-after') ?? null,
      });
    }
    return (await res.json()) as T;
  }

  private async upsertDeduplicatedLead(
    input: Omit<EcoFreelanceLead, 'id' | 'updatedAt'> & { dedupeKey: string },
    now: number
  ): Promise<{ lead: EcoFreelanceLead; inserted: boolean }> {
    const existingAll = await this.repo.listFreelanceLeads();
    const existing = existingAll.find((l) => l.dedupeKey === input.dedupeKey);
    if (existing) {
      return { lead: existing, inserted: false };
    }
    const created = await this.repo.upsertFreelanceLead({
      ...input,
      updatedAt: now,
    });
    return { lead: created, inserted: true };
  }

  /**
   * Fetch active job leads from the official Freelancer.com REST API (read-only).
   */
  public async fetchFreelancerApiLeads(params: {
    query: string;
    skills?: string[];
    limit?: number;
    oauthToken?: string;
    autoSubmit?: boolean;
    now?: number;
  }): Promise<FreelanceIngestionResult> {
    this.assertNoAutoSubmit({ autoSubmit: params.autoSubmit });
    const now = params.now ?? Date.now();
    const limit = Math.min(50, Math.max(1, params.limit ?? 20));

    const exec = await this.runtime.executeWithCache<
      Array<{
        id: number | string;
        title: string;
        preview_description?: string;
        seo_url?: string;
        budget?: { minimum?: number; maximum?: number };
        currency?: { code?: string };
      }>
    >(
      {
        connectorId: 'freelancer:api',
        connectorType: 'freelancer',
        label: 'Freelancer.com Official API',
        entityKey: `active:${params.query.trim().toLowerCase()}`,
        quotaCost: 1,
        now,
      },
      async () => {
        const token = params.oauthToken ?? (await this.vault.getCredential('freelancer:default'))?.secret ?? '';
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (token) headers['freelancer-oauth-v1'] = token;

        const res = await this.fetchJson<{
          result?: {
            projects?: Array<{
              id: number | string;
              title: string;
              preview_description?: string;
              seo_url?: string;
              budget?: { minimum?: number; maximum?: number };
              currency?: { code?: string };
            }>;
          };
        }>(`${FREELANCER_API_BASE}/projects/active/?query=${encodeURIComponent(params.query)}&limit=${limit}`, headers);

        return res.result?.projects ?? [];
      }
    );

    const ingestedLeads: EcoFreelanceLead[] = [];
    let dedupedCount = 0;

    for (const proj of exec.data ?? []) {
      const dedupeKey = `freelancer:${proj.id}`;
      const sourceUrl = proj.seo_url
        ? `https://www.freelancer.com/projects/${proj.seo_url.replace(/^\/+/, '')}`
        : `https://www.freelancer.com/projects/${proj.id}`;

      const { lead, inserted } = await this.upsertDeduplicatedLead(
        {
          contactId: null,
          projectId: null,
          platform: 'freelancer',
          title: proj.title || `Freelancer Project #${proj.id}`,
          budgetMin: typeof proj.budget?.minimum === 'number' ? proj.budget.minimum : null,
          budgetMax: typeof proj.budget?.maximum === 'number' ? proj.budget.maximum : null,
          currency: proj.currency?.code ?? 'USD',
          stage: 'lead',
          matchScore: scoreLeadFit(proj.title ?? '', proj.preview_description ?? '', params.skills ?? []),
          sourceUrl,
          unreadMessagesCount: 0,
          nextFollowupAt: null,
          dedupeKey,
        },
        now
      );

      if (inserted) ingestedLeads.push(lead);
      else dedupedCount += 1;
    }

    return {
      source: 'freelancer_api',
      complianceZone: FREELANCE_COMPLIANCE_ZONE,
      autoSubmitEnabled: false,
      ingestedLeads,
      dedupedCount,
    };
  }

  /**
   * Pure Green-Zone job alert email parser (works with both Gmail API and IMAP fetched emails).
   * Supports Upwork, Freelancer.com, Fiverr, PeoplePerHour, Contra, and LinkedIn job alert emails.
   */
  public async ingestJobAlertEmails(params: {
    emails: JobAlertEmailInput[];
    skills?: string[];
    source?: 'gmail_alerts' | 'imap_alerts';
    autoSubmit?: boolean;
    now?: number;
  }): Promise<FreelanceIngestionResult> {
    this.assertNoAutoSubmit({ autoSubmit: params.autoSubmit });
    const now = params.now ?? Date.now();
    const ingestedLeads: EcoFreelanceLead[] = [];
    let dedupedCount = 0;

    for (const email of params.emails) {
      const platform = detectPlatformFromEmail(email.from, email.subject, email.bodyText);
      const sourceUrl = extractFirstJobUrl(email.bodyText);
      const budget = extractBudgetRange(`${email.subject}\n${email.bodyText}`);
      const cleanTitle = email.subject
        .replace(/^(new job( alert)?|upwork|freelancer|job match)\s*[:|-]\s*/i, '')
        .trim();
      const dedupeSeed = sourceUrl || `${email.id}:${cleanTitle}`;
      const dedupeKey = makeDedupeKey(platform, dedupeSeed);

      const { lead, inserted } = await this.upsertDeduplicatedLead(
        {
          contactId: null,
          projectId: null,
          platform,
          title: cleanTitle || email.subject || 'Untitled Job Alert',
          budgetMin: budget.min,
          budgetMax: budget.max,
          currency: budget.currency,
          stage: 'lead',
          matchScore: scoreLeadFit(cleanTitle, email.bodyText, params.skills ?? []),
          sourceUrl,
          unreadMessagesCount: 0,
          nextFollowupAt: null,
          dedupeKey,
        },
        now
      );

      if (inserted) ingestedLeads.push(lead);
      else dedupedCount += 1;
    }

    return {
      source: params.source ?? 'gmail_alerts',
      complianceZone: FREELANCE_COMPLIANCE_ZONE,
      autoSubmitEnabled: false,
      ingestedLeads,
      dedupedCount,
    };
  }

  /**
   * Resolve a valid Gmail access token from `ConnectorCredentialVault` for multi-account
   * JSON credentials (`gmail:<email>`) or legacy raw bearer string (`gmail:default`),
   * refreshing via `refreshToken` automatically when expired.
   */
  private async resolveGmailAccessToken(params?: {
    accessToken?: string;
    credentialId?: string;
    accountEmail?: string;
    now?: number;
  }): Promise<string> {
    if (params?.accessToken?.trim()) {
      return params.accessToken.trim();
    }
    const now = params?.now ?? Date.now();

    const candidateIds: string[] = [];
    if (params?.credentialId?.trim()) {
      candidateIds.push(params.credentialId.trim());
    } else if (params?.accountEmail?.trim()) {
      candidateIds.push(`gmail:${params.accountEmail.trim().toLowerCase()}`);
    } else {
      const metas = await this.vault.listMetadata('gmail').catch((): ConnectorCredentialRecord[] => []);
      for (const m of metas) {
        if (m.hasSecret) candidateIds.push(m.id);
      }
      if (!candidateIds.includes('gmail:default')) {
        candidateIds.push('gmail:default');
      }
    }

    return resolveGmailVaultAccessToken({
      vault: this.vault,
      candidateIds,
      fetchImpl: this.fetchImpl,
      nowMs: now,
    });
  }

  /**
   * Fetch recent freelance job alert emails using the official Gmail REST API (`gmail.readonly`).
   */
  public async fetchGmailJobAlertLeads(params?: {
    query?: string;
    skills?: string[];
    maxResults?: number;
    accessToken?: string;
    credentialId?: string;
    accountEmail?: string;
    autoSubmit?: boolean;
    now?: number;
  }): Promise<FreelanceIngestionResult> {
    this.assertNoAutoSubmit({ autoSubmit: params?.autoSubmit });
    const now = params?.now ?? Date.now();
    const q =
      params?.query ??
      'from:(upwork.com OR freelancer.com OR fiverr.com OR contra.com) (job OR invite OR project) newer_than:7d';
    const maxResults = Math.min(25, Math.max(1, params?.maxResults ?? 15));

    const token = await this.resolveGmailAccessToken({
      accessToken: params?.accessToken,
      credentialId: params?.credentialId,
      accountEmail: params?.accountEmail,
      now,
    });

    const headers = { Authorization: `Bearer ${token}` };
    const list = await this.fetchJson<{ messages?: Array<{ id: string }> }>(
      `${GMAIL_API_BASE}/messages?q=${encodeURIComponent(q)}&maxResults=${maxResults}`,
      headers
    );

    const emails: JobAlertEmailInput[] = [];
    for (const msgRef of list.messages ?? []) {
      const detail = await this.fetchJson<{
        id: string;
        snippet?: string;
        internalDate?: string;
        payload?: { headers?: Array<{ name: string; value: string }> };
      }>(`${GMAIL_API_BASE}/messages/${encodeURIComponent(msgRef.id)}?format=metadata`, headers);

      const hdrs = detail.payload?.headers ?? [];
      const getHdr = (name: string): string =>
        hdrs.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';

      emails.push({
        id: detail.id,
        from: getHdr('From'),
        subject: getHdr('Subject'),
        bodyText: detail.snippet ?? '',
        receivedAt: detail.internalDate ? Number(detail.internalDate) : now,
      });
    }

    return this.ingestJobAlertEmails({
      emails,
      skills: params?.skills,
      source: 'gmail_alerts',
      now,
    });
  }

  /**
   * Saves an AI-drafted proposal strictly in `draft` status for human review & manual 1-click
   * "Open Job & Copy" submission. NEVER submits automatically.
   */
  public async createHumanReviewProposalDraft(params: {
    leadId: string;
    coverLetterMd: string;
    bidAmount?: number | null;
    currency?: string;
    autoSubmit?: boolean;
  }): Promise<HumanProposalHandoff> {
    this.assertNoAutoSubmit({ autoSubmit: params.autoSubmit });

    const leads = await this.repo.listFreelanceLeads();
    const lead = leads.find((l) => l.id === params.leadId);
    if (!lead) {
      throw new Error(`Freelance lead not found: ${params.leadId}`);
    }

    const existingProposals = await this.repo.listFreelanceProposals(params.leadId);
    const nextVersion = existingProposals.length > 0 ? Math.max(...existingProposals.map((p) => p.version)) + 1 : 1;

    const proposal = await this.repo.upsertFreelanceProposal({
      leadId: params.leadId,
      version: nextVersion,
      bidAmount: params.bidAmount ?? lead.budgetMax ?? lead.budgetMin ?? null,
      currency: params.currency ?? lead.currency,
      coverLetterMd: params.coverLetterMd,
      draftedBy: 'ai',
      status: 'draft', // Always draft — human submits manually
      submittedAt: null,
    });

    await this.repo.upsertFreelanceLead({
      ...lead,
      stage: 'proposal_drafted',
    });

    return {
      proposal,
      openJobUrl: lead.sourceUrl,
      requiresManualSubmission: true,
      complianceNotice: 'Review draft, copy cover letter, and submit manually on the platform.',
    };
  }
}

export const freelanceConnector = FreelanceConnector.getInstance();
