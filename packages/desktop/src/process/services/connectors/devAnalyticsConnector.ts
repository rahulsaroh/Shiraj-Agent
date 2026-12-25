/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import type { EcoAppMetricSnapshot } from '@/common/ecosystem/types';
import { createLogger } from '@/common/utils/logger';
import { EcosystemRepository } from '../ecosystem/ecosystemRepository';
import { connectorCredentialVault, type ConnectorCredentialVault } from './connectorCredentialVault';
import {
  connectorRuntime,
  createConnectorHttpError,
  DEFAULT_CONNECTOR_QUOTA_POLICIES,
  type ConnectorRuntime,
} from './connectorRuntime';

const logger = createLogger('devAnalyticsConnector');

const GITHUB_API_BASE = 'https://api.github.com';

export type LocalGitActivitySummary = {
  repoPath: string;
  sinceDays: number;
  totalCommits: number;
  featureCommits: number;
  fixCommits: number;
  latestCommitSubject: string | null;
  latestCommitDate: string | null;
};

export type StoreCsvKind = 'google_play' | 'app_store_connect';

export type StoreCsvImportResult = {
  productId: string;
  store: StoreCsvKind;
  rowsImported: number;
  latestSnapshot: EcoAppMetricSnapshot | null;
};

export type WebAnalyticsConfig =
  | {
      provider: 'plausible';
      siteId: string;
      baseUrl?: string;
      apiKey?: string;
    }
  | {
      provider: 'ga4';
      propertyId: string;
      accessToken?: string;
    };

function todayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function normalizeDate(raw: string): string | null {
  const trimmed = raw.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(trimmed);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (slash) {
    return `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
  }
  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return null;
}

function numVal(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[$,\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Dev & Product Analytics Connector:
 * - Local read-only `git` commit/feature activity reader
 * - GitHub REST API (5,000 req/hr quota policy via `ConnectorRuntime`)
 * - Google Play Developer Reporting / App Store Connect CSV importer
 * - Plausible / GA4 web analytics snapshot fetcher
 * All write normalized records into SQLite `eco_app_metric_snapshots`.
 */
export class DevAnalyticsConnector {
  private static instance: DevAnalyticsConnector | null = null;
  private readonly repo: EcosystemRepository;
  private readonly runtime: ConnectorRuntime;
  private readonly vault: ConnectorCredentialVault;
  private readonly fetchImpl: typeof fetch;
  private readonly gitExec: (repoPath: string, args: string[]) => string;

  constructor(options?: {
    repo?: EcosystemRepository;
    runtime?: ConnectorRuntime;
    vault?: ConnectorCredentialVault;
    fetchImpl?: typeof fetch;
    gitExec?: (repoPath: string, args: string[]) => string;
  }) {
    this.repo = options?.repo ?? EcosystemRepository.getInstance();
    this.runtime = options?.runtime ?? connectorRuntime;
    this.vault = options?.vault ?? connectorCredentialVault;
    this.fetchImpl = options?.fetchImpl ?? fetch;
    this.gitExec =
      options?.gitExec ??
      ((repoPath: string, args: string[]): string =>
        execFileSync('git', ['-C', repoPath, ...args], {
          encoding: 'utf-8',
          timeout: 8_000,
          stdio: ['ignore', 'pipe', 'pipe'],
        }));
  }

  public static getInstance(): DevAnalyticsConnector {
    if (!DevAnalyticsConnector.instance) {
      DevAnalyticsConnector.instance = new DevAnalyticsConnector();
    }
    return DevAnalyticsConnector.instance;
  }

  /** Local read-only git log reader (zero network, no shell injection). */
  public readLocalGitActivity(repoPath: string, sinceDays = 30): LocalGitActivitySummary {
    if (!repoPath.trim() || !fs.existsSync(repoPath)) {
      return {
        repoPath,
        sinceDays,
        totalCommits: 0,
        featureCommits: 0,
        fixCommits: 0,
        latestCommitSubject: null,
        latestCommitDate: null,
      };
    }

    try {
      const stdout = this.gitExec(repoPath, [
        'log',
        `--since=${Math.max(1, sinceDays)}.days.ago`,
        '--pretty=format:%cs%x1f%s',
      ]);
      const lines = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);

      let featureCommits = 0;
      let fixCommits = 0;
      for (const line of lines) {
        const subject = (line.split('\x1f')[1] ?? '').toLowerCase();
        if (/^feat(\(|:|\s)/.test(subject) || subject.includes('add ')) featureCommits += 1;
        if (/^fix(\(|:|\s)/.test(subject)) fixCommits += 1;
      }

      const firstParts = lines[0]?.split('\x1f') ?? [];
      return {
        repoPath,
        sinceDays,
        totalCommits: lines.length,
        featureCommits,
        fixCommits,
        latestCommitDate: firstParts[0] || null,
        latestCommitSubject: firstParts[1] || null,
      };
    } catch (err) {
      logger.warn(`[DevAnalyticsConnector] Failed to read git log at ${repoPath}:`, err);
      return {
        repoPath,
        sinceDays,
        totalCommits: 0,
        featureCommits: 0,
        fixCommits: 0,
        latestCommitSubject: null,
        latestCommitDate: null,
      };
    }
  }

  /** Sync local git feature velocity into `eco_app_metric_snapshots` without zeroing existing downloads/users. */
  public async syncLocalGitSnapshot(
    productId: string,
    repoPath: string,
    options?: { sinceDays?: number; now?: number }
  ): Promise<EcoAppMetricSnapshot> {
    const now = options?.now ?? Date.now();
    const dateKey = todayKey(now);
    const activity = this.readLocalGitActivity(repoPath, options?.sinceDays ?? 30);
    const existing = (await this.repo.listAppMetrics(productId))[0];

    return this.repo.upsertAppMetric({
      productId,
      dateKey,
      downloadsTotal: existing?.downloadsTotal ?? 0,
      downloadsDelta: existing?.downloadsDelta ?? 0,
      activeUsers: existing?.activeUsers ?? 0,
      featuresAddedCount: activity.featureCommits,
      bugsOpenCount: existing?.bugsOpenCount ?? 0,
      revenueUsd: existing?.revenueUsd ?? 0,
      recordedAt: now,
    });
  }

  private async fetchJson<T>(
    url: string,
    headers: Record<string, string>,
    init?: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> }
  ): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        ...init,
        headers: {
          Accept: 'application/json',
          ...headers,
          ...init?.headers,
        },
      });
    } catch (err) {
      throw createConnectorHttpError(err instanceof Error ? err.message : String(err), { isOffline: true });
    }
    if (!res.ok) {
      const body = await res.text().catch((): string => '');
      throw createConnectorHttpError(`DevAnalytics HTTP ${res.status}: ${body.slice(0, 200)}`, {
        httpStatus: res.status,
        retryAfter: res.headers?.get?.('retry-after') ?? null,
      });
    }
    return (await res.json()) as T;
  }

  /**
   * Sync GitHub repository activity (open bugs/issues, recent merged feature PRs, releases)
   * using GitHub REST API (5,000 req/hr quota policy) and write into `eco_app_metric_snapshots`.
   */
  public async syncGitHubRepoActivity(params: {
    productId: string;
    owner: string;
    repo: string;
    token?: string;
    now?: number;
  }): Promise<{ snapshot: EcoAppMetricSnapshot | null; sourceStatus: string; fromCache: boolean }> {
    const now = params.now ?? Date.now();
    const dateKey = todayKey(now);
    const connectorId = `github:${params.owner}/${params.repo}`;

    const exec = await this.runtime.executeWithCache<EcoAppMetricSnapshot>(
      {
        connectorId,
        connectorType: 'github',
        label: `${params.owner}/${params.repo}`,
        entityKey: 'repo_metrics',
        quotaCost: 2,
        quotaPolicy: DEFAULT_CONNECTOR_QUOTA_POLICIES.github,
        now,
      },
      async () => {
        const storedCred = params.token ? { secret: params.token } : await this.vault.getCredential('github:default');
        const headers: Record<string, string> = {
          'User-Agent': 'AionUi-2027-Ecosystem',
          Accept: 'application/vnd.github+json',
        };
        if (storedCred?.secret) {
          headers.Authorization = `Bearer ${storedCred.secret}`;
        }

        const repoInfo = await this.fetchJson<{ open_issues_count?: number }>(
          `${GITHUB_API_BASE}/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}`,
          headers
        );

        const sinceIso = new Date(now - 30 * 86_400_000).toISOString();
        const commits = await this.fetchJson<Array<{ commit?: { message?: string } }>>(
          `${GITHUB_API_BASE}/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/commits?since=${encodeURIComponent(sinceIso)}&per_page=100`,
          headers
        );

        const featuresAddedCount = commits.filter((c) => {
          const msg = (c.commit?.message ?? '').toLowerCase();
          return /^feat(\(|:|\s)/.test(msg) || msg.includes('merge pull request');
        }).length;

        const existing = (await this.repo.listAppMetrics(params.productId))[0];
        return this.repo.upsertAppMetric({
          productId: params.productId,
          dateKey,
          downloadsTotal: existing?.downloadsTotal ?? 0,
          downloadsDelta: existing?.downloadsDelta ?? 0,
          activeUsers: existing?.activeUsers ?? 0,
          featuresAddedCount,
          bugsOpenCount: Number(repoInfo.open_issues_count ?? 0) || 0,
          revenueUsd: existing?.revenueUsd ?? 0,
          recordedAt: now,
        });
      }
    );

    return {
      snapshot: exec.data,
      sourceStatus: exec.sourceStatus,
      fromCache: exec.fromCache,
    };
  }

  /**
   * Google Play Developer Reporting / App Store Connect CSV Importer.
   * Parses exported store CSVs into `eco_app_metric_snapshots` without requiring paid scraping tools.
   */
  public async importStoreAnalyticsCsv(params: {
    productId: string;
    csvContent: string;
    store: StoreCsvKind;
    now?: number;
  }): Promise<StoreCsvImportResult> {
    const now = params.now ?? Date.now();
    const lines = params.csvContent
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length < 2) {
      return { productId: params.productId, store: params.store, rowsImported: 0, latestSnapshot: null };
    }

    const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
    const colIdx = (...aliases: string[]): number => {
      for (const alias of aliases) {
        const idx = headers.findIndex((h) => h === alias || h.includes(alias));
        if (idx >= 0) return idx;
      }
      return -1;
    };

    const dateCol = colIdx('date', 'day');
    const downloadsDeltaCol = colIdx(
      'daily device installs',
      'installs',
      'units',
      'downloads_delta',
      'new downloads',
      'first-time downloads'
    );
    const downloadsTotalCol = colIdx('total installs', 'cumulative installs', 'downloads_total', 'total downloads');
    const activeUsersCol = colIdx('active device installs', 'active users', 'active devices', 'dau', 'mau');
    const revenueCol = colIdx('revenue', 'proceeds', 'sales', 'revenue_usd');

    const existingLatest = (await this.repo.listAppMetrics(params.productId))[0];
    let runningDownloadsTotal = existingLatest?.downloadsTotal ?? 0;
    let rowsImported = 0;
    let latestSnapshot: EcoAppMetricSnapshot | null = null;

    for (let i = 1; i < lines.length; i++) {
      const cols = parseCsvLine(lines[i]);
      const dateKey = dateCol >= 0 ? normalizeDate(cols[dateCol] ?? '') : null;
      if (!dateKey) continue;

      const delta = downloadsDeltaCol >= 0 ? Math.max(0, Math.round(numVal(cols[downloadsDeltaCol]))) : 0;
      const explicitTotal = downloadsTotalCol >= 0 ? Math.round(numVal(cols[downloadsTotalCol])) : 0;
      if (explicitTotal > 0) {
        runningDownloadsTotal = explicitTotal;
      } else {
        runningDownloadsTotal += delta;
      }
      const activeUsers = activeUsersCol >= 0 ? Math.max(0, Math.round(numVal(cols[activeUsersCol]))) : 0;
      const revenueUsd = revenueCol >= 0 ? Math.max(0, numVal(cols[revenueCol])) : 0;

      latestSnapshot = await this.repo.upsertAppMetric({
        productId: params.productId,
        dateKey,
        downloadsTotal: runningDownloadsTotal,
        downloadsDelta: delta,
        activeUsers,
        featuresAddedCount: existingLatest?.featuresAddedCount ?? 0,
        bugsOpenCount: existingLatest?.bugsOpenCount ?? 0,
        revenueUsd,
        recordedAt: now,
      });
      rowsImported += 1;
    }

    return {
      productId: params.productId,
      store: params.store,
      rowsImported,
      latestSnapshot,
    };
  }

  /**
   * Fetch Plausible or GA4 web analytics snapshot and merge `activeUsers` into `eco_app_metric_snapshots`.
   */
  public async syncWebAnalyticsSnapshot(params: {
    productId: string;
    config: WebAnalyticsConfig;
    now?: number;
  }): Promise<{ snapshot: EcoAppMetricSnapshot | null; sourceStatus: string; fromCache: boolean }> {
    const now = params.now ?? Date.now();
    const dateKey = todayKey(now);
    const connectorId =
      params.config.provider === 'plausible' ? `plausible:${params.config.siteId}` : `ga4:${params.config.propertyId}`;

    const exec = await this.runtime.executeWithCache<EcoAppMetricSnapshot>(
      {
        connectorId,
        connectorType: params.config.provider,
        label: connectorId,
        entityKey: 'web_metrics_30d',
        quotaCost: 1,
        now,
      },
      async () => {
        let activeUsers = 0;
        if (params.config.provider === 'plausible') {
          const baseUrl = (params.config.baseUrl ?? 'https://plausible.io').replace(/\/+$/, '');
          const apiKey = params.config.apiKey ?? (await this.vault.getCredential('plausible:default'))?.secret ?? '';
          if (!apiKey) {
            throw createConnectorHttpError('Plausible API key missing.', { httpStatus: 401 });
          }
          const res = await this.fetchJson<{ results?: { visitors?: { value?: number } } }>(
            `${baseUrl}/api/v1/stats/aggregate?site_id=${encodeURIComponent(params.config.siteId)}&period=30d&metrics=visitors`,
            { Authorization: `Bearer ${apiKey}` }
          );
          activeUsers = Number(res.results?.visitors?.value ?? 0) || 0;
        } else {
          const token = params.config.accessToken ?? (await this.vault.getCredential('ga4:default'))?.secret ?? '';
          if (!token) {
            throw createConnectorHttpError('GA4 OAuth token missing.', { httpStatus: 401 });
          }
          const res = await this.fetchJson<{ rows?: Array<{ metricValues?: Array<{ value?: string }> }> }>(
            `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(params.config.propertyId)}:runReport`,
            { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            {
              method: 'POST',
              body: JSON.stringify({
                dateRanges: [{ startDate: '30daysAgo', endDate: 'today' }],
                metrics: [{ name: 'activeUsers' }],
              }),
            }
          );
          activeUsers = Number(res.rows?.[0]?.metricValues?.[0]?.value ?? 0) || 0;
        }

        const existing = (await this.repo.listAppMetrics(params.productId))[0];
        return this.repo.upsertAppMetric({
          productId: params.productId,
          dateKey,
          downloadsTotal: existing?.downloadsTotal ?? 0,
          downloadsDelta: existing?.downloadsDelta ?? 0,
          activeUsers,
          featuresAddedCount: existing?.featuresAddedCount ?? 0,
          bugsOpenCount: existing?.bugsOpenCount ?? 0,
          revenueUsd: existing?.revenueUsd ?? 0,
          recordedAt: now,
        });
      }
    );

    return {
      snapshot: exec.data,
      sourceStatus: exec.sourceStatus,
      fromCache: exec.fromCache,
    };
  }
}

export const devAnalyticsConnector = DevAnalyticsConnector.getInstance();
