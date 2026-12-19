/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  colIndexToLetter,
  colLetterToIndex,
  expandRange,
  formatCellDisplayValue,
  parseCellRef,
  recalculateSheet,
  type ExcelSheetData,
} from '@/common/excelWorkspace';

function makeSheet(cells: Record<string, string>): ExcelSheetData {
  const mapped: ExcelSheetData['cells'] = {};
  for (const [addr, raw] of Object.entries(cells)) {
    mapped[addr] = { raw, value: raw };
  }
  return {
    name: 'Sheet1',
    rowCount: 20,
    colCount: 10,
    cells: mapped,
    colWidths: {},
  };
}

describe('excelWorkspace formulaEngine', () => {
  it('converts column indices and letters accurately', () => {
    expect(colIndexToLetter(0)).toBe('A');
    expect(colIndexToLetter(25)).toBe('Z');
    expect(colIndexToLetter(26)).toBe('AA');
    expect(colLetterToIndex('A')).toBe(0);
    expect(colLetterToIndex('Z')).toBe(25);
    expect(colLetterToIndex('AA')).toBe(26);
  });

  it('parses cell references and expands ranges', () => {
    expect(parseCellRef('B3')).toEqual({ row: 2, col: 1 });
    expect(parseCellRef('$C$10')).toEqual({ row: 9, col: 2 });
    expect(parseCellRef('invalid')).toBeNull();
    expect(expandRange('A1:B2')).toEqual(['A1', 'B1', 'A2', 'B2']);
  });

  it('evaluates arithmetic, SUM, AVERAGE, MIN, MAX, IF, SUMIF, and COUNTIF', () => {
    const sheet = recalculateSheet(
      makeSheet({
        A1: 'Sales',
        A2: 'East',
        A3: 'West',
        A4: 'East',
        B2: '100',
        B3: '250',
        B4: '150',
        B5: '=SUM(B2:B4)',
        B6: '=AVERAGE(B2:B4)',
        B7: '=MIN(B2:B4)',
        B8: '=MAX(B2:B4)',
        B9: '=IF(B5>400, "High", "Low")',
        B10: '=SUMIF(A2:A4, "East", B2:B4)',
        B11: '=COUNTIF(B2:B4, ">=150")',
        B12: '=(B2+B3)*2',
      })
    );

    expect(sheet.cells.B5.value).toBe(500);
    expect(sheet.cells.B6.value).toBeCloseTo(166.666667, 4);
    expect(sheet.cells.B7.value).toBe(100);
    expect(sheet.cells.B8.value).toBe(250);
    expect(sheet.cells.B9.value).toBe('High');
    expect(sheet.cells.B10.value).toBe(250);
    expect(sheet.cells.B11.value).toBe(2);
    expect(sheet.cells.B12.value).toBe(700);
  });

  it('handles division by zero and circular references safely', () => {
    const sheet = recalculateSheet(
      makeSheet({
        A1: '=10/0',
        B1: '=C1+1',
        C1: '=B1+1',
      })
    );

    expect(sheet.cells.A1.value).toBe('#DIV/0!');
    expect(sheet.cells.B1.value).toBe('#CYCLE!');
  });

  it('formats numbers for currency, percent, and number styles', () => {
    expect(formatCellDisplayValue(1234.5, { numberFormat: 'currency' })).toBe('$1,234.50');
    expect(formatCellDisplayValue(0.256, { numberFormat: 'percent' })).toBe('25.6%');
    expect(formatCellDisplayValue(1234.567, { numberFormat: 'number' })).toBe('1,234.57');
  });
});
