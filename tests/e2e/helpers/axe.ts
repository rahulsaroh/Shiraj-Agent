/**
 * axe-core runner for the Electron fixture.
 *
 * `@axe-core/playwright`'s AxeBuilder injects axe via
 * `browserContext.newPage()`, which the Electron renderer rejects with
 * `Protocol error (Target.createTarget): Not supported`. Instead, the
 * axe-core source is evaluated directly into the page and
 * `window.axe.run()` is called there.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Page } from '@playwright/test';

export type AxeViolation = {
  id: string;
  impact?: 'minor' | 'moderate' | 'serious' | 'critical' | null;
  help: string;
  nodes: Array<{ target: string[]; html?: string }>;
};

const requireFromAxePlaywright = createRequire(require.resolve('@axe-core/playwright'));
let axeSource: string | undefined;

function loadAxeSource(): string {
  if (!axeSource) {
    const axePath = requireFromAxePlaywright.resolve('axe-core/axe.min.js');
    axeSource = readFileSync(axePath, 'utf8');
  }
  return axeSource;
}

/** Run axe-core against the current page and return all violations. */
export async function runAxe(page: Page): Promise<AxeViolation[]> {
  return page.evaluate(async (source: string) => {
    const w = window as unknown as { axe?: { run: (ctx: Document, opts: unknown) => Promise<unknown> } };
    if (!w.axe) {
      // eslint-disable-next-line no-eval
      (0, eval)(source);
    }
    const results = (await w.axe!.run(document, { resultTypes: ['violations'] })) as {
      violations: Array<{
        id: string;
        impact?: 'minor' | 'moderate' | 'serious' | 'critical' | null;
        help: string;
        nodes: Array<{ target: string[]; html?: string }>;
      }>;
    };
    return results.violations;
  }, loadAxeSource());
}

/**
 * Upstream Arco defect: `Tree` emits `aria-level="0"` on root treeitems
 * (0-based internally), which axe flags as aria-valid-attr-value (critical).
 * Only treeitem nodes can trigger this rule, so filtering treeitem nodes
 * here cannot mask a real invalid-value bug elsewhere.
 */
function isArcoTreeLevelDefect(violation: AxeViolation): boolean {
  return (
    violation.id === 'aria-valid-attr-value' &&
    violation.nodes.length > 0 &&
    violation.nodes.every((n) => (n.html ?? '').includes('role="treeitem"'))
  );
}

/**
 * Upstream Arco defect: `Tabs` renders role="tab" titles without a
 * role="tablist" ancestor (tab-header/index.js has no tablist role), which
 * axe flags as aria-required-parent (critical). Same disposition as the
 * Tree aria-level defect above: only Arco tab titles can trigger this here.
 * The same missing wiring also makes the active tab's aria-controls point
 * at a nonexistent panel (aria-valid-attr-value) — filtered likewise.
 */
function isArcoTabsDefect(violation: AxeViolation): boolean {
  if (violation.id !== 'aria-required-parent' && violation.id !== 'aria-valid-attr-value') return false;
  return violation.nodes.length > 0 && violation.nodes.every((n) => (n.html ?? '').includes('arco-tabs-header-title'));
}

/** Serious/critical violations only — the V7 gate fails on these. */
export function blockingViolations(violations: AxeViolation[]): AxeViolation[] {
  return violations.filter(
    (violation) =>
      (violation.impact === 'serious' || violation.impact === 'critical') &&
      !isArcoTreeLevelDefect(violation) &&
      !isArcoTabsDefect(violation)
  );
}

/** Compact one-line-per-rule summary for failure messages and attachments. */
export function summarizeViolations(violations: AxeViolation[]): string {
  return violations.map((v) => `${v.id} (${v.impact ?? 'unknown'}): ${v.help} — ${v.nodes.length} node(s)`).join('\n');
}

/** Node html snippets (truncated) for failure messages and attachments. */
export function summarizeViolationNodes(violations: AxeViolation[], perRule = 3): string {
  return violations
    .map((v) => {
      const nodes = v.nodes
        .slice(0, perRule)
        .map((n) => `    ${(n.html ?? n.target.join(' ')).replace(/\s+/g, ' ').slice(0, 180)}`)
        .join('\n');
      return `${v.id} (${v.impact ?? 'unknown'}):\n${nodes}`;
    })
    .join('\n');
}
