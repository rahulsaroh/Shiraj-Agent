import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const playwright = require.resolve('@playwright/test/cli');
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
      DESIGN_CAPTURE_DIR: resolve(root, 'docs/design/screenshots/baseline'),
    },
    stdio: 'inherit',
  }
);

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
