import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const playwright = require.resolve('@playwright/test/cli');
const baseline = resolve(root, process.env.DESIGN_CAPTURE_DIR || 'docs/design/screenshots/baseline');
if (process.env.E2E_PACKAGED !== '1') {
  const build = spawnSync(process.execPath, ['run', 'package'], { cwd: root, stdio: 'inherit' });
  if (build.error) throw build.error;
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const candidate = mkdtempSync(join(tmpdir(), 'shiraj-design-'));
console.info(`Capturing screenshots to ${candidate}`);
const result = spawnSync(
  'node',
  [
    playwright,
    'test',
    '--config',
    'playwright.config.ts',
    'design-baseline.e2e.ts',
    // Phase W3: dense/locale/content stress fixtures land in the same
    // baseline tree under `<theme>/<width>-sidebar<n>/stress/`.
    'stress-fixtures.e2e.ts',
    '--reporter=list',
  ],
  {
    cwd: root,
    env: {
      ...process.env,
      E2E_DEV: process.env.E2E_PACKAGED === '1' ? '0' : '1',
      DESIGN_CAPTURE_DIR: candidate,
    },
    stdio: 'inherit',
  }
);

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

if (result.status === 0) {
  const seen = new Map<string, string>();
  for (const entry of readdirSync(candidate, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.png')) continue;
    const path = join(entry.parentPath, entry.name);
    const hash = createHash('sha256').update(readFileSync(path)).digest('hex');
    const key = join(dirname(path), hash);
    const previous = seen.get(key);
    if (previous) {
      console.error(`Duplicate scenario images: ${previous} and ${path}`);
      process.exitCode = 1;
    } else {
      seen.set(key, path);
    }
  }
  if (seen.size === 0) throw new Error('No baseline screenshots were captured');
  if (process.exitCode === 0) cpSync(candidate, baseline, { recursive: true });
}
