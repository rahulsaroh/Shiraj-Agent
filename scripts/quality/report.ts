/**
 * Quality metrics & ratchet check script for Shiraj Agent.
 *
 * Usage:
 *   bun scripts/quality/report.ts           # Print markdown table + JSON summary
 *   bun scripts/quality/report.ts --json    # Print JSON only
 *   bun scripts/quality/report.ts --check   # Fail if any metric regresses vs baseline-thresholds.json
 *   bun scripts/quality/report.ts --write-thresholds  # Write docs/quality/baseline-thresholds.json
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '../..');
const PACKAGES_DIR = path.join(ROOT, 'packages');
const RENDERER_DIR = path.join(ROOT, 'packages/desktop/src/renderer');
const OUT_RENDERER_DIR = path.join(ROOT, 'out/renderer');
const THRESHOLDS_PATH = path.join(ROOT, 'docs/quality/baseline-thresholds.json');
const COVERAGE_SUMMARY_PATH = path.join(ROOT, 'coverage/coverage-summary.json');

const IGNORE_DIRS = new Set(['node_modules', 'out', 'dist', '.git', 'coverage', '.tmp-out-backup', 'release']);

export type LargeFileEntry = {
  file: string;
  lines: number;
};

export type QualityMetrics = {
  timestamp: string;
  tsTsxLoc: number;
  tsTsxFileCount: number;
  filesOver800LinesCount: number;
  filesOver800Lines: LargeFileEntry[];
  anyCountNonTest: number;
  consoleLogCountNonTest: number;
  rawInteractiveHtmlCount: number;
  hardcodedHexColorCount: number;
  emojiIconCount: number;
  // V2: ad-hoc text sizes + raw palette classes inside the migrated areas
  // (org / Sider / chat / conversation). Baseline 0 — must not regress.
  v2ScopeAdhocSizeCount: number;
  v2ScopeRawPaletteCount: number;
  filesContainingAionUi: number;
  filesContainingShiraj: number;
  i18nMissingKeysTotal: number;
  i18nMissingByLocale: Record<string, number>;
  rendererBundleSizeBytes: number | null;
  coverageOverallPct: number | null;
  coverageOrgRendererPct: number | null;
  coverageOrgProcessPct: number | null;
};

export type RatchetThresholds = {
  maxFilesOver800Lines: number;
  maxAnyCountNonTest: number;
  maxConsoleLogCountNonTest: number;
  maxRawInteractiveHtmlCount: number;
  maxHardcodedHexColorCount: number;
  maxEmojiIconCount: number;
  maxV2ScopeAdhocSizeCount: number;
  maxV2ScopeRawPaletteCount: number;
  maxI18nMissingKeysTotal: number;
  maxRendererBundleSizeBytes: number | null;
};

function walkFiles(dir: string, exts: Set<string>, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (IGNORE_DIRS.has(entry.name) || entry.name.startsWith('.tmp-')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, exts, out);
    } else if (entry.isFile() && exts.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

function isTestFile(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, '/');
  return (
    norm.includes('/__tests__/') ||
    norm.endsWith('.test.ts') ||
    norm.endsWith('.test.tsx') ||
    norm.endsWith('.spec.ts') ||
    norm.endsWith('.spec.tsx') ||
    norm.endsWith('.bun.test.ts') ||
    norm.endsWith('.d.ts')
  );
}

function countLines(content: string): number {
  if (content.length === 0) return 0;
  return content.split(/\r?\n/).length;
}

function countMatches(content: string, regex: RegExp): number {
  const m = content.match(regex);
  return m ? m.length : 0;
}

function computeI18nMissing(): { total: number; byLocale: Record<string, number> } {
  const configPath = path.join(ROOT, 'packages/desktop/src/common/config/i18n-config.json');
  const localesDir = path.join(ROOT, 'packages/desktop/src/renderer/services/i18n/locales');
  if (!fs.existsSync(configPath) || !fs.existsSync(localesDir)) {
    return { total: 0, byLocale: {} };
  }

  const config = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as {
    referenceLanguage: string;
    supportedLanguages: string[];
  };

  function flattenKeys(obj: unknown, prefix = ''): Set<string> {
    const keys = new Set<string>();
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return keys;
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const next = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        for (const sub of flattenKeys(v, next)) keys.add(sub);
      } else {
        keys.add(next);
      }
    }
    return keys;
  }

  const refDir = path.join(localesDir, config.referenceLanguage);
  const refModules = fs.existsSync(refDir) ? fs.readdirSync(refDir).filter((f) => f.endsWith('.json')) : [];

  const refKeysByModule = new Map<string, Set<string>>();
  for (const mod of refModules) {
    const data = JSON.parse(fs.readFileSync(path.join(refDir, mod), 'utf-8')) as unknown;
    refKeysByModule.set(mod, flattenKeys(data));
  }

  const byLocale: Record<string, number> = {};
  let total = 0;

  for (const lang of config.supportedLanguages) {
    if (lang === config.referenceLanguage) continue;
    let missing = 0;
    for (const [mod, refKeys] of refKeysByModule.entries()) {
      const modPath = path.join(localesDir, lang, mod);
      if (!fs.existsSync(modPath)) {
        missing += refKeys.size;
        continue;
      }
      const localeKeys = flattenKeys(JSON.parse(fs.readFileSync(modPath, 'utf-8')) as unknown);
      for (const k of refKeys) {
        if (!localeKeys.has(k)) missing++;
      }
    }
    byLocale[lang] = missing;
    total += missing;
  }

  return { total, byLocale };
}

function getDirSizeBytes(dir: string): number | null {
  if (!fs.existsSync(dir)) return null;
  let total = 0;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += getDirSizeBytes(full) ?? 0;
    } else if (entry.isFile()) {
      total += fs.statSync(full).size;
    }
  }
  return total;
}

type CoverageSummaryEntry = {
  lines?: { total: number; covered: number; pct: number };
};

function computeCoverage(): {
  overall: number | null;
  orgRenderer: number | null;
  orgProcess: number | null;
} {
  if (!fs.existsSync(COVERAGE_SUMMARY_PATH)) {
    return { overall: null, orgRenderer: null, orgProcess: null };
  }
  const raw = JSON.parse(fs.readFileSync(COVERAGE_SUMMARY_PATH, 'utf-8')) as Record<string, CoverageSummaryEntry>;
  const overall = raw.total?.lines?.pct ?? null;

  const calcPrefix = (needle: string): number | null => {
    let total = 0;
    let covered = 0;
    for (const [filePath, entry] of Object.entries(raw)) {
      if (filePath === 'total') continue;
      const norm = filePath.replace(/\\/g, '/');
      if (norm.includes(needle) && entry.lines) {
        total += entry.lines.total;
        covered += entry.lines.covered;
      }
    }
    if (total === 0) return null;
    return Math.round((covered / total) * 10000) / 100;
  };

  return {
    overall,
    orgRenderer: calcPrefix('packages/desktop/src/renderer/pages/organization/'),
    orgProcess: calcPrefix('packages/desktop/src/process/services/org/'),
  };
}

export function collectMetrics(): QualityMetrics {
  const tsFiles = walkFiles(PACKAGES_DIR, new Set(['.ts', '.tsx']));
  let tsTsxLoc = 0;
  const filesOver800Lines: LargeFileEntry[] = [];
  let anyCountNonTest = 0;
  let consoleLogCountNonTest = 0;
  let filesContainingAionUi = 0;
  let filesContainingShiraj = 0;

  for (const file of tsFiles) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf-8');
    const lines = countLines(content);
    tsTsxLoc += lines;

    if (!isTestFile(rel) && lines > 800) {
      filesOver800Lines.push({ file: rel, lines });
    }

    if (!isTestFile(rel)) {
      const codeOnly = content
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split(/\r?\n/)
        .filter((line) => !/^\s*(\/\/|\*)/.test(line))
        .join('\n');
      anyCountNonTest += countMatches(codeOnly, /(:\s*any\b|\bas\s+any\b)/g);
      consoleLogCountNonTest += countMatches(codeOnly, /\bconsole\.log\s*\(/g);
    }

    if (/aionui/i.test(content)) filesContainingAionUi++;
    if (/shiraj/i.test(content)) filesContainingShiraj++;
  }

  filesOver800Lines.sort((a, b) => b.lines - a.lines);

  const rendererFiles = walkFiles(RENDERER_DIR, new Set(['.tsx', '.css', '.ts']));
  let rawInteractiveHtmlCount = 0;
  let hardcodedHexColorCount = 0;
  let emojiIconCount = 0;
  let v2ScopeAdhocSizeCount = 0;
  let v2ScopeRawPaletteCount = 0;
  const V2_SCOPE_PREFIXES = [
    'packages/desktop/src/renderer/pages/organization/',
    'packages/desktop/src/renderer/components/layout/Sider/',
    'packages/desktop/src/renderer/components/chat/',
    'packages/desktop/src/renderer/pages/conversation/',
  ];
  const RAW_PALETTE =
    /\b(?:bg|text|border|from|via|to|ring)-(?:slate|gray|grey|zinc|stone|neutral|emerald|green|teal|lime|red|rose|amber|yellow|orange|blue|sky|cyan|indigo|violet|purple)-\d{2,3}\b/g;

  // Common UI emoji range (pictographs, symbols, dingbats, flags)
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu;

  // Emoji catalog files contain the characters users pick and insert into
  // messages — that is content data, not emoji used as UI icons, so the
  // emoji-as-icon metric excludes them.
  const emojiCatalogFiles = new Set(['packages/desktop/src/renderer/components/chat/EmojiPicker.tsx']);

  // Hex values assigned to a CSS custom property definition are the token
  // palette itself (the semantic source other files consume), not hardcoded
  // component colors. Count hex only on lines that are not definitions.
  const countHardcodedHex = (content: string): number => {
    let total = 0;
    // Strip block comments first: contrast-ratio documentation cites hex
    // values that are not color usage.
    const stripped = content.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const line of stripped.split(/\r?\n/)) {
      if (/--[\w-]+['"]?\s*:/.test(line)) continue;
      total += countMatches(line, /#[0-9a-fA-F]{3,8}\b/g);
    }
    return total;
  };

  for (const file of rendererFiles) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    if (isTestFile(rel)) continue;
    const ext = path.extname(file);
    const content = fs.readFileSync(file, 'utf-8');

    if (ext === '.tsx') {
      rawInteractiveHtmlCount += countMatches(content, /<(button|input|select|textarea)\b/g);
      if (!emojiCatalogFiles.has(rel)) {
        emojiIconCount += countMatches(content, emojiRegex);
      }
    }
    if (ext === '.tsx' || ext === '.css') {
      hardcodedHexColorCount += countHardcodedHex(content);
    }
    if (ext === '.tsx' && V2_SCOPE_PREFIXES.some((p) => rel.startsWith(p))) {
      v2ScopeAdhocSizeCount += countMatches(content, /\btext-\d+px\b/g);
      v2ScopeRawPaletteCount += countMatches(content, RAW_PALETTE);
    }
  }

  const i18n = computeI18nMissing();
  const cov = computeCoverage();

  return {
    timestamp: new Date().toISOString(),
    tsTsxLoc,
    tsTsxFileCount: tsFiles.length,
    filesOver800LinesCount: filesOver800Lines.length,
    filesOver800Lines,
    anyCountNonTest,
    consoleLogCountNonTest,
    rawInteractiveHtmlCount,
    hardcodedHexColorCount,
    emojiIconCount,
    v2ScopeAdhocSizeCount,
    v2ScopeRawPaletteCount,
    filesContainingAionUi,
    filesContainingShiraj,
    i18nMissingKeysTotal: i18n.total,
    i18nMissingByLocale: i18n.byLocale,
    rendererBundleSizeBytes: getDirSizeBytes(OUT_RENDERER_DIR),
    coverageOverallPct: cov.overall,
    coverageOrgRendererPct: cov.orgRenderer,
    coverageOrgProcessPct: cov.orgProcess,
  };
}

function formatBytes(bytes: number | null): string {
  if (bytes === null) return 'not built';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB (${bytes.toLocaleString()} B)`;
}

function printMarkdown(m: QualityMetrics): void {
  console.log('# Quality Metrics Report\n');
  console.log(`Generated: ${m.timestamp}\n`);
  console.log('| Metric | Value |');
  console.log('| --- | --- |');
  console.log(`| Total TS/TSX LOC (\`packages/\`) | ${m.tsTsxLoc.toLocaleString()} (${m.tsTsxFileCount} files) |`);
  console.log(`| Files > 800 lines (non-test) | ${m.filesOver800LinesCount} |`);
  console.log(`| \`: any\` / \`as any\` (non-test) | ${m.anyCountNonTest} |`);
  console.log(`| \`console.log\` (non-test) | ${m.consoleLogCountNonTest} |`);
  console.log(
    `| Raw interactive HTML (\`<button>\`, \`<input>\`, \`<select>\`, \`<textarea>\`) in renderer | ${m.rawInteractiveHtmlCount} |`
  );
  console.log(`| Hardcoded hex colors in renderer (\`.tsx\`/\`.css\`) | ${m.hardcodedHexColorCount} |`);
  console.log(`| Non-ASCII emoji in renderer \`.tsx\` | ${m.emojiIconCount} |`);
  console.log(`| V2 scope ad-hoc \`text-*px\` (org/Sider/chat/conversation) | ${m.v2ScopeAdhocSizeCount} |`);
  console.log(`| V2 scope raw palette classes (org/Sider/chat/conversation) | ${m.v2ScopeRawPaletteCount} |`);
  console.log(`| TS/TSX files mentioning \`AionUi\` | ${m.filesContainingAionUi} |`);
  console.log(`| TS/TSX files mentioning \`Shiraj\` | ${m.filesContainingShiraj} |`);
  console.log(`| Missing i18n keys (across non-ref locales) | ${m.i18nMissingKeysTotal} |`);
  console.log(`| Renderer bundle size (\`out/renderer\`) | ${formatBytes(m.rendererBundleSizeBytes)} |`);
  if (m.coverageOverallPct !== null) {
    console.log(`| Coverage (overall) | ${m.coverageOverallPct}% |`);
    console.log(`| Coverage (\`renderer/pages/organization\`) | ${m.coverageOrgRendererPct ?? 'n/a'}% |`);
    console.log(`| Coverage (\`process/services/org\`) | ${m.coverageOrgProcessPct ?? 'n/a'}% |`);
  }
}

function runRatchetCheck(m: QualityMetrics): number {
  if (!fs.existsSync(THRESHOLDS_PATH)) {
    console.error(`Missing thresholds file: ${THRESHOLDS_PATH}`);
    return 1;
  }
  const thresholds = JSON.parse(fs.readFileSync(THRESHOLDS_PATH, 'utf-8')) as RatchetThresholds;
  const failures: string[] = [];

  const checkMax = (label: string, actual: number, max: number) => {
    if (actual > max) {
      failures.push(`${label}: ${actual} > baseline threshold ${max}`);
    }
  };

  checkMax('filesOver800LinesCount', m.filesOver800LinesCount, thresholds.maxFilesOver800Lines);
  checkMax('anyCountNonTest', m.anyCountNonTest, thresholds.maxAnyCountNonTest);
  checkMax('consoleLogCountNonTest', m.consoleLogCountNonTest, thresholds.maxConsoleLogCountNonTest);
  checkMax('rawInteractiveHtmlCount', m.rawInteractiveHtmlCount, thresholds.maxRawInteractiveHtmlCount);
  checkMax('hardcodedHexColorCount', m.hardcodedHexColorCount, thresholds.maxHardcodedHexColorCount);
  checkMax('emojiIconCount', m.emojiIconCount, thresholds.maxEmojiIconCount);
  checkMax('v2ScopeAdhocSizeCount', m.v2ScopeAdhocSizeCount, thresholds.maxV2ScopeAdhocSizeCount);
  checkMax('v2ScopeRawPaletteCount', m.v2ScopeRawPaletteCount, thresholds.maxV2ScopeRawPaletteCount);
  checkMax('i18nMissingKeysTotal', m.i18nMissingKeysTotal, thresholds.maxI18nMissingKeysTotal);

  if (
    thresholds.maxRendererBundleSizeBytes !== null &&
    m.rendererBundleSizeBytes !== null &&
    m.rendererBundleSizeBytes > thresholds.maxRendererBundleSizeBytes
  ) {
    failures.push(
      `rendererBundleSizeBytes: ${m.rendererBundleSizeBytes} > baseline threshold ${thresholds.maxRendererBundleSizeBytes}`
    );
  }

  if (failures.length > 0) {
    console.error('Quality ratchet check FAILED:');
    for (const f of failures) console.error(`  - ${f}`);
    return 1;
  }

  console.log('Quality ratchet check PASSED (no regressions vs baseline thresholds).');
  return 0;
}

function main(): void {
  const args = new Set(process.argv.slice(2));
  const metrics = collectMetrics();

  if (args.has('--write-thresholds')) {
    const thresholds: RatchetThresholds = {
      maxFilesOver800Lines: metrics.filesOver800LinesCount,
      maxAnyCountNonTest: metrics.anyCountNonTest,
      maxConsoleLogCountNonTest: metrics.consoleLogCountNonTest,
      maxRawInteractiveHtmlCount: metrics.rawInteractiveHtmlCount,
      maxHardcodedHexColorCount: metrics.hardcodedHexColorCount,
      maxEmojiIconCount: metrics.emojiIconCount,
      maxV2ScopeAdhocSizeCount: metrics.v2ScopeAdhocSizeCount,
      maxV2ScopeRawPaletteCount: metrics.v2ScopeRawPaletteCount,
      maxI18nMissingKeysTotal: metrics.i18nMissingKeysTotal,
      maxRendererBundleSizeBytes: metrics.rendererBundleSizeBytes,
    };
    fs.mkdirSync(path.dirname(THRESHOLDS_PATH), { recursive: true });
    fs.writeFileSync(THRESHOLDS_PATH, JSON.stringify(thresholds, null, 2) + '\n', 'utf-8');
    console.log(`Wrote thresholds to ${path.relative(ROOT, THRESHOLDS_PATH)}`);
    return;
  }

  if (args.has('--json')) {
    console.log(JSON.stringify(metrics, null, 2));
  } else {
    printMarkdown(metrics);
  }

  if (args.has('--check')) {
    process.exit(runRatchetCheck(metrics));
  }
}

main();
