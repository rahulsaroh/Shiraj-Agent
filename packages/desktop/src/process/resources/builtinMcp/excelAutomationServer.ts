#!/usr/bin/env node
/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Built-in MCP server for Live Interactive Excel Workspace Automation ("aionui-excel-automation").
 * Runs as a standalone stdio process and forwards live spreadsheet actions to the Electron
 * main process bridge so the user watches the agent open, click, type formulas, format,
 * and expand columns live inside the right-side Preview panel.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { BUILTIN_EXCEL_AUTOMATION_NAME } from './constants';

type BridgeResponse = {
  requestId?: string;
  success: boolean;
  data?: unknown;
  error?: string;
};

const logDiagnostic = (message: string): void => {
  process.stderr.write(`[builtin-mcp-excel-automation] ${message}\n`);
};

async function callExcelBridge(payload: Record<string, unknown>): Promise<BridgeResponse> {
  const port = process.env.AIONUI_EXCEL_AUTOMATION_PORT;
  const token = process.env.AIONUI_EXCEL_AUTOMATION_TOKEN;

  if (!port || !token) {
    return {
      success: false,
      error: 'Excel Automation bridge is unavailable (missing AIONUI_EXCEL_AUTOMATION_PORT or TOKEN).',
    };
  }

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/excel-tool`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const text = await res.text();
      return { success: false, error: `Excel bridge HTTP ${res.status}: ${text}` };
    }

    return (await res.json()) as BridgeResponse;
  } catch (err) {
    return {
      success: false,
      error: `Excel bridge communication failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function formatResponse(response: BridgeResponse) {
  if (!response.success) {
    return {
      content: [{ type: 'text' as const, text: `Error: ${response.error || 'Excel automation failed'}` }],
      isError: true,
    };
  }
  const text =
    typeof response.data === 'string' ? response.data : JSON.stringify(response.data ?? { success: true }, null, 2);
  return {
    content: [{ type: 'text' as const, text }],
  };
}

const server = new McpServer({
  name: BUILTIN_EXCEL_AUTOMATION_NAME,
  version: '1.0.0',
});

server.tool(
  'excel_open',
  'Open a local Excel (.xlsx/.xls/.csv) file inside the right-side interactive workspace panel so the user can watch live automation and edit manually.',
  {
    filePath: z.string().describe('Absolute path to the Excel file to open (or create if new).'),
    sheetName: z.string().optional().describe('Optional sheet name to switch to.'),
  },
  async ({ filePath, sheetName }) => formatResponse(await callExcelBridge({ action: 'open', filePath, sheetName }))
);

server.tool(
  'excel_read_sheet',
  'Read live cell values and formulas from the open Excel workbook in the right-side panel.',
  {
    filePath: z.string().describe('Absolute path to the Excel file.'),
    sheetName: z.string().optional().describe('Optional sheet name (defaults to active sheet).'),
    range: z.string().optional().describe('Optional A1:D20 range to read (defaults to all populated cells).'),
  },
  async ({ filePath, sheetName, range }) =>
    formatResponse(await callExcelBridge({ action: 'read_sheet', filePath, sheetName, range }))
);

server.tool(
  'excel_click_cell',
  'Visibly move the live agent cursor to a cell and click it in the right-side Excel panel.',
  {
    filePath: z.string().describe('Absolute path to the Excel file.'),
    cell: z.string().describe('Target cell address, e.g. B2.'),
    sheetName: z.string().optional().describe('Optional sheet name.'),
    label: z.string().optional().describe('Optional caption shown on the live agent cursor.'),
  },
  async ({ filePath, cell, sheetName, label }) =>
    formatResponse(await callExcelBridge({ action: 'click_cell', filePath, cell, sheetName, label }))
);

server.tool(
  'excel_set_cell',
  'Visibly click a cell and type a value (or formula starting with =) into it live in the right-side Excel panel.',
  {
    filePath: z.string().describe('Absolute path to the Excel file.'),
    cell: z.string().describe('Target cell address, e.g. B2.'),
    value: z.string().describe('Value or formula to enter.'),
    sheetName: z.string().optional().describe('Optional sheet name.'),
    label: z.string().optional().describe('Optional caption shown on the live agent cursor.'),
  },
  async ({ filePath, cell, value, sheetName, label }) =>
    formatResponse(await callExcelBridge({ action: 'set_cell', filePath, cell, value, sheetName, label }))
);

server.tool(
  'excel_set_formula',
  'Visibly click a cell, type an Excel formula (e.g. =SUM(B2:B10)), and evaluate it live.',
  {
    filePath: z.string().describe('Absolute path to the Excel file.'),
    cell: z.string().describe('Target cell address, e.g. B11.'),
    formula: z.string().describe('Excel formula, e.g. =SUM(B2:B10) or =AVERAGE(C2:C10).'),
    sheetName: z.string().optional().describe('Optional sheet name.'),
    label: z.string().optional().describe('Optional caption shown on the live agent cursor.'),
  },
  async ({ filePath, cell, formula, sheetName, label }) =>
    formatResponse(await callExcelBridge({ action: 'set_formula', filePath, cell, formula, sheetName, label }))
);

server.tool(
  'excel_format_range',
  'Highlight a cell or range and apply formatting (bold, italic, underline, colors, alignment, currency/percent/number) live.',
  {
    filePath: z.string().describe('Absolute path to the Excel file.'),
    range: z.string().describe('Cell or range such as A1:E1 or B2:B10.'),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    bgColor: z.string().optional().describe('Background fill hex color, e.g. #dbeafe.'),
    textColor: z.string().optional().describe('Text hex color, e.g. #1d4ed8.'),
    align: z.enum(['left', 'center', 'right']).optional(),
    numberFormat: z.enum(['general', 'number', 'currency', 'percent']).optional(),
    sheetName: z.string().optional(),
    label: z.string().optional(),
  },
  async ({ filePath, range, sheetName, label, ...style }) =>
    formatResponse(await callExcelBridge({ action: 'format_range', filePath, range, sheetName, label, style }))
);

server.tool(
  'excel_expand_column',
  'Visibly move the cursor to a column header border and expand/auto-fit the column width.',
  {
    filePath: z.string().describe('Absolute path to the Excel file.'),
    column: z.string().describe('Column letter, e.g. A, B, C.'),
    width: z.number().optional().describe('Optional explicit pixel width; omit to auto-fit.'),
    sheetName: z.string().optional(),
    label: z.string().optional(),
  },
  async ({ filePath, column, width, sheetName, label }) =>
    formatResponse(await callExcelBridge({ action: 'expand_column', filePath, column, width, sheetName, label }))
);

server.tool(
  'excel_autofit_columns',
  'Auto-fit all column widths in the active sheet.',
  {
    filePath: z.string().describe('Absolute path to the Excel file.'),
    sheetName: z.string().optional(),
  },
  async ({ filePath, sheetName }) =>
    formatResponse(await callExcelBridge({ action: 'autofit_columns', filePath, sheetName }))
);

server.tool(
  'excel_add_sheet',
  'Add a new worksheet tab and switch to it live.',
  {
    filePath: z.string().describe('Absolute path to the Excel file.'),
    newSheetName: z.string().describe('Name of the new worksheet.'),
  },
  async ({ filePath, newSheetName }) =>
    formatResponse(await callExcelBridge({ action: 'add_sheet', filePath, newSheetName }))
);

server.tool(
  'excel_save',
  'Save the current live Excel workbook edits and formulas back to disk.',
  {
    filePath: z.string().describe('Absolute path to the Excel file.'),
  },
  async ({ filePath }) => formatResponse(await callExcelBridge({ action: 'save', filePath }))
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  logDiagnostic('Excel Automation MCP server connected via stdio');
}

main().catch((err) => {
  logDiagnostic(`Fatal error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
