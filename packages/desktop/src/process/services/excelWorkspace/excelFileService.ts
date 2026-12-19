/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import * as XLSX from 'xlsx-republish';
import {
  formatCellRef,
  parseCellRef,
  recalculateSheet,
  type ExcelCellData,
  type ExcelSheetData,
  type ExcelWorkbookData,
} from '@/common/excelWorkspace';

const MIN_ROWS = 30;
const MIN_COLS = 12;

function resolveTargetPath(filePath: string, workspace?: string): string {
  const trimmed = filePath.trim();
  if (path.isAbsolute(trimmed)) {
    return path.normalize(trimmed);
  }
  if (workspace) {
    return path.resolve(workspace, trimmed);
  }
  return path.resolve(trimmed);
}

/**
 * Load an Excel (.xlsx/.xls/.csv) workbook from disk into our structured editable model.
 * If the file does not exist yet, initializes an empty workbook ready to edit and save.
 */
export async function loadExcelWorkbook(filePath: string, workspace?: string): Promise<ExcelWorkbookData> {
  const resolvedPath = resolveTargetPath(filePath, workspace);
  const fileName = path.basename(resolvedPath);

  let buffer: Buffer | null = null;
  try {
    buffer = await fs.readFile(resolvedPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'ENOENT') {
      throw err;
    }
  }

  if (!buffer) {
    const emptySheet: ExcelSheetData = {
      name: 'Sheet1',
      rowCount: MIN_ROWS,
      colCount: MIN_COLS,
      cells: {},
      colWidths: {},
    };
    return {
      filePath: resolvedPath,
      fileName,
      activeSheet: 'Sheet1',
      sheets: [emptySheet],
    };
  }

  const wb = XLSX.read(buffer, { type: 'buffer', cellFormula: true, cellStyles: true });
  const sheetNames = wb.SheetNames.length > 0 ? wb.SheetNames : ['Sheet1'];

  const sheets: ExcelSheetData[] = sheetNames.map((name) => {
    const ws = wb.Sheets[name];
    const cells: Record<string, ExcelCellData> = {};
    const colWidths: Record<number, number> = {};
    let maxRow = MIN_ROWS - 1;
    let maxCol = MIN_COLS - 1;

    if (ws) {
      for (const [key, cellObj] of Object.entries(ws)) {
        if (key.startsWith('!')) continue;
        const coord = parseCellRef(key);
        if (!coord) continue;
        if (coord.row > maxRow) maxRow = coord.row;
        if (coord.col > maxCol) maxCol = coord.col;

        const sheetCell = cellObj as XLSX.CellObject;
        const hasFormula = typeof sheetCell.f === 'string' && sheetCell.f.length > 0;
        const raw = hasFormula
          ? `=${sheetCell.f}`
          : sheetCell.v !== undefined && sheetCell.v !== null
            ? String(sheetCell.v)
            : '';

        const value: string | number | boolean | null =
          typeof sheetCell.v === 'number' || typeof sheetCell.v === 'boolean' || typeof sheetCell.v === 'string'
            ? sheetCell.v
            : raw;

        const normalizedAddr = formatCellRef(coord.row, coord.col);
        cells[normalizedAddr] = {
          raw,
          value,
          ...(hasFormula ? { formula: sheetCell.f } : {}),
        };
      }

      const colsMeta = ws['!cols'] as Array<{ wpx?: number; wch?: number }> | undefined;
      if (Array.isArray(colsMeta)) {
        colsMeta.forEach((colInfo, idx) => {
          if (!colInfo) return;
          if (typeof colInfo.wpx === 'number' && colInfo.wpx > 0) {
            colWidths[idx] = Math.round(colInfo.wpx);
          } else if (typeof colInfo.wch === 'number' && colInfo.wch > 0) {
            colWidths[idx] = Math.round(colInfo.wch * 8 + 16);
          }
        });
      }
    }

    return recalculateSheet({
      name,
      rowCount: Math.max(MIN_ROWS, maxRow + 6),
      colCount: Math.max(MIN_COLS, maxCol + 4),
      cells,
      colWidths,
    });
  });

  return {
    filePath: resolvedPath,
    fileName,
    activeSheet: sheets[0]?.name ?? 'Sheet1',
    sheets,
  };
}

/**
 * Save our structured workbook model back to disk as a valid .xlsx (or .csv) file,
 * preserving both computed values and formulas.
 */
export async function saveExcelWorkbook(workbookData: ExcelWorkbookData): Promise<{ filePath: string }> {
  const targetPath = path.normalize(workbookData.filePath);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });

  const wb = XLSX.utils.book_new();

  for (const rawSheet of workbookData.sheets) {
    const sheet = recalculateSheet(rawSheet);
    const ws: XLSX.WorkSheet = {};
    let maxRow = 0;
    let maxCol = 0;

    for (const [addr, cell] of Object.entries(sheet.cells)) {
      const coord = parseCellRef(addr);
      if (!coord) continue;
      if (!cell.raw && (cell.value === '' || cell.value === null)) continue;

      if (coord.row > maxRow) maxRow = coord.row;
      if (coord.col > maxCol) maxCol = coord.col;

      const cellObj: XLSX.CellObject = { t: 's', v: '' };
      if (typeof cell.value === 'number' && Number.isFinite(cell.value)) {
        cellObj.t = 'n';
        cellObj.v = cell.value;
      } else if (typeof cell.value === 'boolean') {
        cellObj.t = 'b';
        cellObj.v = cell.value;
      } else {
        cellObj.t = 's';
        cellObj.v = cell.value !== null && cell.value !== undefined ? String(cell.value) : '';
      }

      if (cell.raw.startsWith('=')) {
        cellObj.f = cell.raw.slice(1);
      }

      if (cell.style?.numberFormat === 'currency') {
        cellObj.z = '$#,##0.00';
      } else if (cell.style?.numberFormat === 'percent') {
        cellObj.z = '0.0%';
      } else if (cell.style?.numberFormat === 'number') {
        cellObj.z = '#,##0.00';
      }

      ws[formatCellRef(coord.row, coord.col)] = cellObj;
    }

    ws['!ref'] = XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: maxRow, c: maxCol },
    });

    const maxWidthCol = Math.max(
      maxCol,
      ...Object.keys(sheet.colWidths)
        .map((k) => Number.parseInt(k, 10))
        .filter(Number.isFinite)
    );
    if (maxWidthCol >= 0) {
      const cols: Array<{ wpx?: number; wch?: number }> = [];
      for (let c = 0; c <= maxWidthCol; c++) {
        const w = sheet.colWidths[c];
        cols.push(w ? { wpx: w, wch: Math.max(4, Math.round((w - 16) / 8)) } : {});
      }
      ws['!cols'] = cols;
    }

    XLSX.utils.book_append_sheet(wb, ws, sheet.name);
  }

  const ext = path.extname(targetPath).toLowerCase();
  const bookType: XLSX.BookType = ext === '.csv' ? 'csv' : 'xlsx';
  const outBuffer = XLSX.write(wb, { type: 'buffer', bookType }) as Buffer;
  await fs.writeFile(targetPath, outBuffer);

  return { filePath: targetPath };
}
