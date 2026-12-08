/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { test, expect } from '../fixtures';

test('shows an unavailable state and no actions for a missing pipeline run', async ({ page }) => {
  await page.evaluate(() => {
    window.location.hash = '#/pipeline/aionui-missing-pipeline';
  });
  await expect(page.getByText('Pipeline run not found.')).toBeVisible();
  await expect(page.getByTestId('pipeline-run-timeline')).toHaveCount(0);
  await expect(page.getByTestId('btn-resume-run')).toHaveCount(0);
  await page.getByRole('link', { name: 'Back to Chat' }).click();
  await expect(page.getByText('Pipeline runs', { exact: true })).toBeVisible();
});
