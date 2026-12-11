/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Performance budget enforcement (R6).
 *
 * Measures the built renderer bundle in out/renderer/assets against
 * scripts/perf/budgets.json and exits non-zero on any breach. Optionally also
 * validates a startup benchmark report (`bun run bench:startup -- --output x.json`)
 * against the startup/idle-memory budgets.
 *
 * Usage:
 *   bunx tsx scripts/perf/check-bundle-budgets.ts [--assets <dir>] [--budgets <file>]
 *        [--startup-report <bench.json>]
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

type Budgets = {
  bundle: {
    vendorJsMaxBytes: number;
    mainEntryMaxBytes: number;
    totalJsMaxBytes: number;
  };
  startup: { medianTimeToInteractiveMsMax: number };
  idleMemory: { mainRssMedianMaxBytes: number; rendererUsedMedianMaxBytes: number };
};

function parseArgs(argv: string[]): { assetsDir: string; budgetsPath: string; startupReport: string | null } {
  const get = (flag: string): string | undefined => {
    const idx = argv.indexOf(flag);
    return idx >= 0 ? argv[idx + 1] : undefined;
  };
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  return {
    assetsDir: get('--assets') ?? path.join(repoRoot, 'out', 'renderer', 'assets'),
    budgetsPath: get('--budgets') ?? path.join(repoRoot, 'scripts', 'perf', 'budgets.json'),
    startupReport: get('--startup-report') ?? null,
  };
}

function fmtKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} kB`;
}

function main(): void {
  const { assetsDir, budgetsPath, startupReport } = parseArgs(process.argv.slice(2));

  if (!existsSync(assetsDir)) {
    console.error(`[perf] assets dir not found: ${assetsDir} (run "bun run package" first)`);
    process.exit(2);
  }
  const budgets = JSON.parse(readFileSync(budgetsPath, 'utf-8')) as Budgets;

  const files = readdirSync(assetsDir)
    .filter((f) => f.endsWith('.js'))
    .map((name) => ({ name, size: statSync(path.join(assetsDir, name)).size }));

  const isCoreVendor = (name: string): boolean =>
    /^vendor-.*\.js$/.test(name) && !name.startsWith('vendor-diff-') && !name.startsWith('vendor-icons-');
  const vendorBytes = files.filter((f) => isCoreVendor(f.name)).reduce((sum, f) => sum + f.size, 0);
  const mainEntryBytes = files
    .filter((f) => /^index-.*\.js$/.test(f.name))
    .reduce((max, f) => Math.max(max, f.size), 0);
  const totalJsBytes = files.reduce((sum, f) => sum + f.size, 0);

  const rows: Array<{ label: string; actual: number; budget: number; unit: string }> = [
    { label: 'vendor JS', actual: vendorBytes, budget: budgets.bundle.vendorJsMaxBytes, unit: 'bytes' },
    {
      label: 'main entry (largest index-*.js)',
      actual: mainEntryBytes,
      budget: budgets.bundle.mainEntryMaxBytes,
      unit: 'bytes',
    },
    { label: 'total renderer JS', actual: totalJsBytes, budget: budgets.bundle.totalJsMaxBytes, unit: 'bytes' },
  ];

  if (startupReport) {
    if (!existsSync(startupReport)) {
      console.error(`[perf] startup report not found: ${startupReport}`);
      process.exit(2);
    }
    const report = JSON.parse(readFileSync(startupReport, 'utf-8')) as {
      stats?: { wallTimeToInteractive?: { median?: number } };
      memorySummary?: { idleMainRss?: { median?: number }; idleRendererUsed?: { median?: number } } | null;
    };
    const tti = report.stats?.wallTimeToInteractive?.median;
    if (typeof tti === 'number') {
      rows.push({
        label: 'startup median time-to-interactive',
        actual: tti,
        budget: budgets.startup.medianTimeToInteractiveMsMax,
        unit: 'ms',
      });
    } else {
      console.warn('[perf] startup report has no wallTimeToInteractive stats; skipping startup budget');
    }
    const mem = report.memorySummary;
    if (mem?.idleMainRss && typeof mem.idleMainRss.median === 'number') {
      rows.push({
        label: 'idle main RSS (median)',
        actual: mem.idleMainRss.median,
        budget: budgets.idleMemory.mainRssMedianMaxBytes,
        unit: 'bytes',
      });
    }
    if (mem?.idleRendererUsed && typeof mem.idleRendererUsed.median === 'number') {
      rows.push({
        label: 'idle renderer heap (median)',
        actual: mem.idleRendererUsed.median,
        budget: budgets.idleMemory.rendererUsedMedianMaxBytes,
        unit: 'bytes',
      });
    }
  }

  console.log('[perf] Performance budget check');
  console.log('-'.repeat(72));
  let failed = false;
  for (const row of rows) {
    const ok = row.actual <= row.budget;
    if (!ok) failed = true;
    const actual = row.unit === 'bytes' ? fmtKb(row.actual) : `${row.actual} ${row.unit}`;
    const budget = row.unit === 'bytes' ? fmtKb(row.budget) : `${row.budget} ${row.unit}`;
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${row.label.padEnd(38)} ${actual.padStart(12)}  <= ${budget}`);
  }
  console.log('-'.repeat(72));

  if (failed) {
    console.error('[perf] Budget breach — see scripts/perf/budgets.json and docs/security/PERFORMANCE.md');
    process.exit(1);
  }
  console.log('[perf] All budgets satisfied.');
}

main();
