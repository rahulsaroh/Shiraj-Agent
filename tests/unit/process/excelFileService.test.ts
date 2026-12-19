/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadExcelWorkbook, saveExcelWorkbook } from '@process/services/excelWorkspace';

describe('excelFileService', () => {
  let tmpDir: string | null = null;

  afterEach(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  it('creates an empty editable workbook for a new path and round-trips formulas & widths on save', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aionui-excel-test-'));
    const xlsxPath = path.join(tmpDir, 'budget.xlsx');

    const initial = await loadExcelWorkbook(xlsxPath);
    expect(initial.sheets).toHaveLength(1);
    expect(initial.activeSheet).toBe('Sheet1');

    initial.sheets[0].cells.A1 = { raw: 'Item', value: 'Item' };
    initial.sheets[0].cells.B1 = { raw: 'Amount', value: 'Amount' };
    initial.sheets[0].cells.A2 = { raw: 'Hosting', value: 'Hosting' };
    initial.sheets[0].cells.B2 = { raw: '120', value: 120 };
    initial.sheets[0].cells.A3 = { raw: 'Total', value: 'Total' };
    initial.sheets[0].cells.B3 = { raw: '=SUM(B2:B2)*2', value: 0 };
    initial.sheets[0].colWidths[0] = 180;

    await saveExcelWorkbook(initial);

    const reloaded = await loadExcelWorkbook(xlsxPath);
    expect(reloaded.sheets[0].cells.A1.value).toBe('Item');
    expect(reloaded.sheets[0].cells.B2.value).toBe(120);
    expect(reloaded.sheets[0].cells.B3.raw).toBe('=SUM(B2:B2)*2');
    expect(reloaded.sheets[0].cells.B3.value).toBe(240);
    expect(reloaded.sheets[0].colWidths[0]).toBe(180);
  });
});
