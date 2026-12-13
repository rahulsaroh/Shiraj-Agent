/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Injection helpers for the Phase W3 stress fixtures. Org data goes through
 * the preload `electronAPI.orgSaveData` seam — the same write path
 * `useOrgStore.saveStored` uses (SQLite read model) — plus a reload so the
 * store re-hydrates from the seeded bundle. Workplace conversations go
 * through the aioncore REST API (`POST /api/conversations`), then pin
 * (`extra.pinned`) and archive (`POST /api/sidebar/conversation/:id/archive`)
 * are applied exactly as the sidebar itself applies them.
 */
import type { Page } from '@playwright/test';
import { expect } from '../../../fixtures';

/** Org persistence keys (mirrors `STORAGE_KEYS` in `useOrgStore.ts`). */
const ORG_KEYS = {
  hierarchy: 'aionui:org-hierarchy',
  projects: 'aionui:org-projects',
  conversations: 'aionui:org-conversations',
  selected: 'aionui:org-selected-conversation',
  scope: 'aionui:active-scope',
} as const;

export interface OrgSeedPayload {
  hierarchyJson: unknown;
  projectsJson: unknown;
  conversationsJson: unknown;
  selectedConversationId: string;
}

/**
 * Persist the dense org bundle via the app's own org storage seams, then
 * reload. Hierarchy + conversations go through `orgSaveData` (per-key
 * `org_state`, whitelisted `aionui:org-*` keys, no entity-count caps);
 * projects go through `orgSaveProjects` because the store hydrates them
 * from the normalized `org_projects` table (`getProjects`), not the legacy
 * `aionui:org-projects` key. `orgSaveFullBundle` is deliberately NOT used:
 * `validateBundleShape` caps departments at 100 / members at 1000, below
 * the W3 dense-fixture scale.
 */
export async function injectOrgFixture(page: Page, payload: OrgSeedPayload): Promise<void> {
  const ok = await page.evaluate(async (seed) => {
    const api = (
      window as unknown as {
        electronAPI?: {
          orgSaveData?: (p: { key: string; value: string }) => Promise<boolean>;
          orgSaveProjects?: (p: { projects: unknown[]; mode?: 'organization' }) => Promise<boolean>;
        };
      }
    ).electronAPI;
    if (!api?.orgSaveData || !api?.orgSaveProjects) return false;
    const writes: Array<[string, string]> = [
      ['aionui:org-hierarchy', JSON.stringify(seed.hierarchyJson)],
      ['aionui:org-conversations', JSON.stringify(seed.conversationsJson)],
      ['aionui:org-selected-conversation', JSON.stringify(seed.selectedConversationId)],
      ['aionui:active-scope', JSON.stringify('organization')],
    ];
    for (const [key, value] of writes) {
      if (!(await api.orgSaveData({ key, value }))) return false;
    }
    const projects = seed.projectsJson as unknown[];
    if (!Array.isArray(projects)) return false;
    if (!(await api.orgSaveProjects({ projects, mode: 'organization' }))) return false;
    return true;
  }, payload);
  expect(ok, 'orgSaveData seam must be available and accept the dense fixture').toBe(true);
  await page.reload();
  await page.waitForFunction(
    () => typeof (window as unknown as { __backendPort?: number }).__backendPort !== 'undefined',
    undefined,
    { timeout: 30_000 }
  );
}

interface BackendCreateBody {
  type: string;
  name: string;
  extra: Record<string, unknown>;
}

/**
 * Seed `count` REST conversations, then archive the fixture's archive subset.
 * Pin state travels in `extra.pinned` (read back by `sidebarMapper`).
 */
export async function injectWorkplaceFixture(
  page: Page,
  bodies: BackendCreateBody[],
  archiveIndices: readonly number[]
): Promise<string[]> {
  return page.evaluate(
    async ({ seedBodies, archiveIdx }) => {
      const port = (window as unknown as { __backendPort?: number }).__backendPort;
      if (!port) throw new Error('backend port unavailable');
      const base = `http://127.0.0.1:${port}`;
      const ids: string[] = [];
      for (const body of seedBodies) {
        const res = await fetch(`${base}/api/conversations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const json = (await res.json().catch(() => null)) as { data?: { id?: string } } | null;
        if (!res.ok || !json?.data?.id) throw new Error(`seed failed HTTP ${res.status} for ${body.name}`);
        ids.push(json.data.id);
      }
      for (const idx of archiveIdx) {
        const id = ids[idx];
        if (!id) continue;
        const res = await fetch(`${base}/api/sidebar/conversation/${encodeURIComponent(id)}/archive`, {
          method: 'POST',
        });
        if (!res.ok) throw new Error(`archive failed HTTP ${res.status} for index ${idx}`);
      }
      return ids;
    },
    { seedBodies: bodies, archiveIdx: archiveIndices }
  );
}

/**
 * Frame-time probe over the (scrollable) sidebar list: scrolls the busiest
 * scroll container for ~1.5 s and reports mean/max frame time + jank count.
 * Returns numbers so the spec can assert a budget and record the values.
 */
export async function measureSidebarScroll(
  page: Page
): Promise<{ meanMs: number; maxMs: number; jank: number; frames: number }> {
  return page.evaluate(async () => {
    const doc = document;
    const candidates = Array.from(doc.querySelectorAll<HTMLElement>('*')).filter((el) => {
      const style = getComputedStyle(el);
      return /(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 200;
    });
    const target = candidates.toSorted((a, b) => b.scrollHeight - a.scrollHeight)[0];
    if (!target) throw new Error('no scrollable sidebar container found for frame-time probe');

    const frames: number[] = [];
    const start = performance.now();
    let last = start;
    await new Promise<void>((resolve) => {
      const tick = (t: number) => {
        frames.push(t - last);
        last = t;
        target.scrollTop = Math.min(target.scrollHeight, target.scrollTop + 120);
        if (t - start < 1500) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
    const samples = frames.slice(1);
    const mean = samples.reduce((s, v) => s + v, 0) / Math.max(samples.length, 1);
    const max = samples.reduce((m, v) => Math.max(m, v), 0);
    const jank = samples.filter((v) => v > 50).length;
    return { meanMs: Math.round(mean * 10) / 10, maxMs: Math.round(max), jank, frames: samples.length };
  });
}
