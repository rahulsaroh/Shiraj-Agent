/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type ExcelHorizontalAlign = 'left' | 'center' | 'right';

export type ExcelNumberFormat = 'general' | 'number' | 'currency' | 'percent';

export type ExcelCellStyle = {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  textColor?: string;
  bgColor?: string;
  align?: ExcelHorizontalAlign;
  numberFormat?: ExcelNumberFormat;
};

export type ExcelCellData = {
  /** Raw user/agent input: literal value or formula starting with '=' */
  raw: string;
  /** Computed value (number, string, boolean, or error string like '#REF!') */
  value: string | number | boolean | null;
  /** Optional formula string without leading '=' if cell holds a formula */
  formula?: string;
  style?: ExcelCellStyle;
};

export type ExcelSheetData = {
  name: string;
  rowCount: number;
  colCount: number;
  /** Map keyed by A1-style address (e.g. "B3") */
  cells: Record<string, ExcelCellData>;
  /** Custom column widths in pixels keyed by 0-based column index */
  colWidths: Record<number, number>;
};

export type ExcelWorkbookData = {
  filePath: string;
  fileName: string;
  activeSheet: string;
  sheets: ExcelSheetData[];
};

export type ExcelAutomationAction =
  | 'open'
  | 'read_sheet'
  | 'click_cell'
  | 'select_range'
  | 'set_cell'
  | 'set_formula'
  | 'format_range'
  | 'expand_column'
  | 'autofit_columns'
  | 'add_sheet'
  | 'switch_sheet'
  | 'save';

export type ExcelAutomationCommand = {
  requestId: string;
  filePath: string;
  action: ExcelAutomationAction;
  sheetName?: string;
  cell?: string;
  range?: string;
  value?: string;
  formula?: string;
  style?: ExcelCellStyle;
  column?: string | number;
  width?: number;
  newSheetName?: string;
  /** Optional human-readable label displayed on the live agent cursor */
  label?: string;
  /** Optional animation speed multiplier (default 1) */
  animate?: boolean;
};

export type ExcelAutomationResult = {
  requestId: string;
  success: boolean;
  data?: unknown;
  error?: string;
};

export type ExcelOpenFileEvent = {
  filePath: string;
  fileName: string;
  workspace?: string;
};
