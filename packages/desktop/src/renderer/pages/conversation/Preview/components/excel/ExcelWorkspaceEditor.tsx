/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  colIndexToLetter,
  colLetterToIndex,
  expandRange,
  formatCellDisplayValue,
  formatCellRef,
  parseCellRef,
  recalculateSheet,
  type CellCoord,
  type ExcelAutomationCommand,
  type ExcelCellStyle,
  type ExcelHorizontalAlign,
  type ExcelNumberFormat,
  type ExcelSheetData,
  type ExcelWorkbookData,
} from '@/common/excelWorkspace';
import { Button, Input, Message, Spin } from '@arco-design/web-react';
import { Plus } from '@icon-park/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import AgentCursorOverlay, { type AgentCursorState } from './AgentCursorOverlay';
import ExcelGrid, { type SelectionRange } from './ExcelGrid';
import ExcelToolbar from './ExcelToolbar';
import styles from './ExcelWorkspace.module.css';

type ExcelWorkspaceEditorProps = {
  filePath?: string;
  workspace?: string;
  onSwitchToReadOnly?: () => void;
};

const MAX_HISTORY = 40;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function normalizePathKey(p?: string): string {
  if (!p) return '';
  return p.replace(/\\/g, '/').toLowerCase();
}

function estimateColumnWidth(sheet: ExcelSheetData, colIndex: number): number {
  let maxLen = 4;
  for (const [addr, cell] of Object.entries(sheet.cells)) {
    const coord = parseCellRef(addr);
    if (!coord || coord.col !== colIndex) continue;
    const text = formatCellDisplayValue(cell.value, cell.style);
    if (text.length > maxLen) maxLen = text.length;
  }
  return Math.max(84, Math.min(360, maxLen * 8 + 26));
}

function ensureSheetBounds(sheet: ExcelSheetData, row: number, col: number): ExcelSheetData {
  const nextRowCount = Math.max(sheet.rowCount, row + 5);
  const nextColCount = Math.max(sheet.colCount, col + 3);
  if (nextRowCount === sheet.rowCount && nextColCount === sheet.colCount) return sheet;
  return { ...sheet, rowCount: nextRowCount, colCount: nextColCount };
}

const ExcelWorkspaceEditor: React.FC<ExcelWorkspaceEditorProps> = ({ filePath, workspace, onSwitchToReadOnly }) => {
  const { t } = useTranslation();
  const [workbook, setWorkbook] = useState<ExcelWorkbookData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [selection, setSelection] = useState<SelectionRange>({
    start: { row: 0, col: 0 },
    end: { row: 0, col: 0 },
  });
  const [editingCell, setEditingCell] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [formulaBarValue, setFormulaBarValue] = useState('');
  const [pulsedCells, setPulsedCells] = useState<Record<string, number>>({});
  const [agentStatus, setAgentStatus] = useState<string | null>(null);
  const [cursor, setCursor] = useState<AgentCursorState>({
    visible: false,
    x: 40,
    y: 40,
    label: '',
    clickSeq: 0,
  });

  const [undoStack, setUndoStack] = useState<ExcelWorkbookData[]>([]);
  const [redoStack, setRedoStack] = useState<ExcelWorkbookData[]>([]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const workbookRef = useRef<ExcelWorkbookData | null>(null);
  const selectionRef = useRef<SelectionRange>(selection);
  const hideCursorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  workbookRef.current = workbook;
  selectionRef.current = selection;

  const activeSheet = useMemo<ExcelSheetData | null>(() => {
    if (!workbook) return null;
    return workbook.sheets.find((s) => s.name === workbook.activeSheet) ?? workbook.sheets[0] ?? null;
  }, [workbook]);

  const activeAddr = formatCellRef(selection.start.row, selection.start.col);
  const activeCell = activeSheet?.cells[activeAddr];

  // Sync formula bar with selected cell
  useEffect(() => {
    if (editingCell === activeAddr) {
      setFormulaBarValue(editingValue);
    } else {
      setFormulaBarValue(activeCell?.raw ?? '');
    }
  }, [activeAddr, activeCell?.raw, editingCell, editingValue]);

  // Load workbook from main process
  const loadWorkbook = useCallback(async () => {
    if (!filePath) {
      setLoading(false);
      setError(t('preview.errors.missingFilePath', { defaultValue: 'Missing file path' }));
      return;
    }
    if (!window.electronAPI?.excelWorkspaceLoad) {
      setLoading(false);
      setError(
        t('preview.excelEditor.desktopOnly', {
          defaultValue: 'Interactive local Excel editing requires the desktop app.',
        })
      );
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await window.electronAPI.excelWorkspaceLoad({ filePath, workspace });
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Failed to load Excel workbook');
      }
      const recalculated: ExcelWorkbookData = {
        ...res.data,
        sheets: res.data.sheets.map((s) => recalculateSheet(s)),
      };
      setWorkbook(recalculated);
      setIsDirty(false);
      setUndoStack([]);
      setRedoStack([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [filePath, t, workspace]);

  useEffect(() => {
    void loadWorkbook();
  }, [loadWorkbook]);

  const mutateWorkbook = useCallback(
    (updater: (prev: ExcelWorkbookData) => ExcelWorkbookData, recordHistory = true) => {
      setWorkbook((prev) => {
        if (!prev) return prev;
        if (recordHistory) {
          setUndoStack((stack) => [...stack.slice(-(MAX_HISTORY - 1)), prev]);
          setRedoStack([]);
        }
        const next = updater(prev);
        workbookRef.current = next;
        return next;
      });
      setIsDirty(true);
    },
    []
  );

  const updateActiveSheet = useCallback(
    (sheetUpdater: (sheet: ExcelSheetData) => ExcelSheetData, recordHistory = true) => {
      mutateWorkbook((prev) => {
        const sheets = prev.sheets.map((s) => (s.name === prev.activeSheet ? recalculateSheet(sheetUpdater(s)) : s));
        return { ...prev, sheets };
      }, recordHistory);
    },
    [mutateWorkbook]
  );

  const handleSave = useCallback(async (): Promise<boolean> => {
    const current = workbookRef.current;
    if (!current || !window.electronAPI?.excelWorkspaceSave) return false;
    setIsSaving(true);
    try {
      const res = await window.electronAPI.excelWorkspaceSave({ workbook: current });
      if (!res.success) {
        Message.error(res.error || t('preview.excelEditor.saveFailed', { defaultValue: 'Failed to save workbook' }));
        return false;
      }
      setIsDirty(false);
      Message.success(t('preview.excelEditor.saved', { defaultValue: 'Excel file saved' }));
      return true;
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setIsSaving(false);
    }
  }, [t]);

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0 || !workbookRef.current) return prev;
      const previous = prev[prev.length - 1];
      setRedoStack((r) => [...r, workbookRef.current!]);
      setWorkbook(previous);
      workbookRef.current = previous;
      setIsDirty(true);
      return prev.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0 || !workbookRef.current) return prev;
      const next = prev[prev.length - 1];
      setUndoStack((u) => [...u, workbookRef.current!]);
      setWorkbook(next);
      workbookRef.current = next;
      setIsDirty(true);
      return prev.slice(0, -1);
    });
  }, []);

  const commitCellValue = useCallback(
    (addr: string, raw: string) => {
      const coord = parseCellRef(addr);
      if (!coord) return;
      updateActiveSheet((sheet) => {
        const bounded = ensureSheetBounds(sheet, coord.row, coord.col);
        const existing = bounded.cells[addr];
        return {
          ...bounded,
          cells: {
            ...bounded.cells,
            [addr]: {
              raw,
              value: raw,
              style: existing?.style,
            },
          },
        };
      });
    },
    [updateActiveSheet]
  );

  const handleSelectCell = useCallback((coord: CellCoord, extend = false) => {
    setEditingCell(null);
    setSelection((prev) => (extend ? { start: prev.start, end: coord } : { start: coord, end: coord }));
  }, []);

  const handleStartEdit = useCallback(
    (addr: string, initialValue?: string) => {
      const existingRaw = activeSheet?.cells[addr]?.raw ?? '';
      setEditingCell(addr);
      setEditingValue(initialValue !== undefined ? initialValue : existingRaw);
    },
    [activeSheet]
  );

  const handleCommitEdit = useCallback(
    (moveDir: 'down' | 'right' | 'none' = 'none') => {
      if (!editingCell) return;
      commitCellValue(editingCell, editingValue);
      const coord = parseCellRef(editingCell);
      setEditingCell(null);
      if (coord && moveDir === 'down') {
        const next = { row: coord.row + 1, col: coord.col };
        setSelection({ start: next, end: next });
      } else if (coord && moveDir === 'right') {
        const next = { row: coord.row, col: coord.col + 1 };
        setSelection({ start: next, end: next });
      }
    },
    [commitCellValue, editingCell, editingValue]
  );

  const handleCancelEdit = useCallback(() => {
    setEditingCell(null);
  }, []);

  const getSelectedAddresses = useCallback((): string[] => {
    const { start, end } = selectionRef.current;
    return expandRange(`${formatCellRef(start.row, start.col)}:${formatCellRef(end.row, end.col)}`);
  }, []);

  const applyStyleToAddresses = useCallback(
    (addrs: string[], patch: Partial<ExcelCellStyle>) => {
      updateActiveSheet((sheet) => {
        const nextCells = { ...sheet.cells };
        for (const addr of addrs) {
          const prevCell = nextCells[addr] ?? { raw: '', value: '' };
          nextCells[addr] = {
            ...prevCell,
            style: { ...prevCell.style, ...patch },
          };
        }
        return { ...sheet, cells: nextCells };
      });
    },
    [updateActiveSheet]
  );

  const handleToggleStyle = useCallback(
    (patch: Partial<ExcelCellStyle>) => {
      applyStyleToAddresses(getSelectedAddresses(), patch);
    },
    [applyStyleToAddresses, getSelectedAddresses]
  );

  const handleSetAlign = useCallback(
    (align: ExcelHorizontalAlign) => {
      applyStyleToAddresses(getSelectedAddresses(), { align });
    },
    [applyStyleToAddresses, getSelectedAddresses]
  );

  const handleSetNumberFormat = useCallback(
    (numberFormat: ExcelNumberFormat) => {
      applyStyleToAddresses(getSelectedAddresses(), { numberFormat });
    },
    [applyStyleToAddresses, getSelectedAddresses]
  );

  const handleResizeColumn = useCallback(
    (col: number, width: number) => {
      updateActiveSheet(
        (sheet) => ({
          ...sheet,
          colWidths: { ...sheet.colWidths, [col]: width },
        }),
        false
      );
    },
    [updateActiveSheet]
  );

  const handleAutoFitColumn = useCallback(
    (col: number) => {
      updateActiveSheet((sheet) => ({
        ...sheet,
        colWidths: { ...sheet.colWidths, [col]: estimateColumnWidth(sheet, col) },
      }));
    },
    [updateActiveSheet]
  );

  const handleAutoFitAllColumns = useCallback(() => {
    updateActiveSheet((sheet) => {
      const nextWidths = { ...sheet.colWidths };
      for (let c = 0; c < sheet.colCount; c++) {
        nextWidths[c] = estimateColumnWidth(sheet, c);
      }
      return { ...sheet, colWidths: nextWidths };
    });
  }, [updateActiveSheet]);

  const handleAddRow = useCallback(() => {
    updateActiveSheet((sheet) => ({ ...sheet, rowCount: sheet.rowCount + 5 }));
  }, [updateActiveSheet]);

  const handleAddColumn = useCallback(() => {
    updateActiveSheet((sheet) => ({ ...sheet, colCount: sheet.colCount + 2 }));
  }, [updateActiveSheet]);

  const handleAddSheet = useCallback(
    (customName?: string) => {
      mutateWorkbook((prev) => {
        const baseName = customName?.trim() || `Sheet${prev.sheets.length + 1}`;
        const uniqueName = prev.sheets.some((s) => s.name === baseName)
          ? `${baseName}_${prev.sheets.length + 1}`
          : baseName;
        const newSheet: ExcelSheetData = {
          name: uniqueName,
          rowCount: 30,
          colCount: 12,
          cells: {},
          colWidths: {},
        };
        return {
          ...prev,
          activeSheet: uniqueName,
          sheets: [...prev.sheets, newSheet],
        };
      });
    },
    [mutateWorkbook]
  );

  const handleSwitchSheet = useCallback((sheetName: string) => {
    setEditingCell(null);
    setWorkbook((prev) => {
      if (!prev || !prev.sheets.some((s) => s.name === sheetName)) return prev;
      const next = { ...prev, activeSheet: sheetName };
      workbookRef.current = next;
      return next;
    });
  }, []);

  // Keyboard shortcuts (Ctrl+S, Ctrl+Z, Ctrl+Y, arrow keys, typing directly)
  const handleContainerKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !editingCell) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !editingCell) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (editingCell || !activeSheet) return;

      const { row, col } = selectionRef.current.start;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const next = { row: Math.min(activeSheet.rowCount - 1, row + 1), col };
        setSelection({ start: next, end: next });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const next = { row: Math.max(0, row - 1), col };
        setSelection({ start: next, end: next });
      } else if (e.key === 'ArrowRight' || e.key === 'Tab') {
        e.preventDefault();
        const next = { row, col: Math.min(activeSheet.colCount - 1, col + 1) };
        setSelection({ start: next, end: next });
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const next = { row, col: Math.max(0, col - 1) };
        setSelection({ start: next, end: next });
      } else if (e.key === 'Enter' || e.key === 'F2') {
        e.preventDefault();
        handleStartEdit(formatCellRef(row, col));
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        for (const addr of getSelectedAddresses()) {
          commitCellValue(addr, '');
        }
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        handleStartEdit(formatCellRef(row, col), e.key);
      }
    },
    [
      activeSheet,
      commitCellValue,
      editingCell,
      getSelectedAddresses,
      handleRedo,
      handleSave,
      handleStartEdit,
      handleUndo,
    ]
  );

  // Move the glowing agent cursor to a specific cell or column header border
  const moveAgentCursorToElement = useCallback(
    async (selector: string, label: string, click = true, edgeRight = false) => {
      const container = containerRef.current;
      if (!container) return;

      const target = container.querySelector<HTMLElement>(selector);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        await sleep(80);
        const containerRect = container.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const x = (edgeRight ? targetRect.right - 2 : targetRect.left + targetRect.width * 0.45) - containerRect.left;
        const y = targetRect.top + targetRect.height * 0.55 - containerRect.top;

        setCursor((prev) => ({
          visible: true,
          x: Math.max(8, Math.min(containerRect.width - 24, x)),
          y: Math.max(8, Math.min(containerRect.height - 24, y)),
          label,
          clickSeq: click ? prev.clickSeq + 1 : prev.clickSeq,
        }));
      } else {
        setCursor((prev) => ({
          ...prev,
          visible: true,
          label,
          clickSeq: click ? prev.clickSeq + 1 : prev.clickSeq,
        }));
      }

      if (hideCursorTimerRef.current) clearTimeout(hideCursorTimerRef.current);
      hideCursorTimerRef.current = setTimeout(() => {
        setCursor((prev) => ({ ...prev, visible: false }));
        setAgentStatus(null);
      }, 2600);
    },
    []
  );

  const pulseAddresses = useCallback((addrs: string[]) => {
    const stamp = Date.now();
    setPulsedCells((prev) => {
      const next = { ...prev };
      for (const a of addrs) next[a] = stamp;
      return next;
    });
  }, []);

  // Execute live automation commands arriving from the built-in Excel MCP server
  const executeAutomationCommand = useCallback(
    async (cmd: ExcelAutomationCommand) => {
      const sendResult = (success: boolean, data?: unknown, errorMsg?: string) => {
        void window.electronAPI?.excelWorkspaceSendCommandResult?.({
          requestId: cmd.requestId,
          success,
          data,
          error: errorMsg,
        });
      };

      const animate = cmd.animate !== false;
      try {
        if (!workbookRef.current) {
          sendResult(false, undefined, 'Workbook is not loaded yet');
          return;
        }

        if (cmd.sheetName && workbookRef.current.activeSheet !== cmd.sheetName) {
          handleSwitchSheet(cmd.sheetName);
          await sleep(animate ? 140 : 20);
        }

        switch (cmd.action) {
          case 'open': {
            setAgentStatus(cmd.label || t('preview.excelEditor.agentOpened', { defaultValue: 'Opened workbook' }));
            sendResult(true, {
              filePath: workbookRef.current.filePath,
              activeSheet: workbookRef.current.activeSheet,
              sheets: workbookRef.current.sheets.map((s) => s.name),
            });
            return;
          }

          case 'read_sheet': {
            const currentSheet =
              workbookRef.current.sheets.find((s) => s.name === (cmd.sheetName || workbookRef.current?.activeSheet)) ??
              workbookRef.current.sheets[0];
            if (!currentSheet) {
              sendResult(false, undefined, 'Sheet not found');
              return;
            }
            const targetAddrs = cmd.range ? expandRange(cmd.range) : Object.keys(currentSheet.cells);
            const snapshot: Record<string, { raw: string; value: unknown; formula?: string }> = {};
            for (const addr of targetAddrs) {
              const cell = currentSheet.cells[addr];
              if (cell) {
                snapshot[addr] = { raw: cell.raw, value: cell.value, formula: cell.formula };
              }
            }
            sendResult(true, {
              sheetName: currentSheet.name,
              rowCount: currentSheet.rowCount,
              colCount: currentSheet.colCount,
              cells: snapshot,
            });
            return;
          }

          case 'click_cell': {
            const addr = (cmd.cell || 'A1').toUpperCase();
            const coord = parseCellRef(addr);
            if (!coord) {
              sendResult(false, undefined, `Invalid cell address: ${addr}`);
              return;
            }
            const label = cmd.label || `Clicking ${addr}`;
            setAgentStatus(label);
            await moveAgentCursorToElement(`[data-cell-addr="${addr}"]`, label, true);
            setSelection({ start: coord, end: coord });
            pulseAddresses([addr]);
            if (animate) await sleep(220);
            const cell = workbookRef.current.sheets.find((s) => s.name === workbookRef.current?.activeSheet)?.cells[
              addr
            ];
            sendResult(true, { cell: addr, raw: cell?.raw ?? '', value: cell?.value ?? '' });
            return;
          }

          case 'select_range': {
            const addrs = expandRange(cmd.range || cmd.cell || 'A1');
            if (addrs.length === 0) {
              sendResult(false, undefined, `Invalid range: ${cmd.range}`);
              return;
            }
            const first = parseCellRef(addrs[0])!;
            const last = parseCellRef(addrs[addrs.length - 1])!;
            const label = cmd.label || `Selecting ${cmd.range}`;
            setAgentStatus(label);
            await moveAgentCursorToElement(`[data-cell-addr="${addrs[0]}"]`, label, true);
            setSelection({ start: first, end: last });
            pulseAddresses(addrs);
            if (animate) await sleep(220);
            sendResult(true, { range: cmd.range, count: addrs.length });
            return;
          }

          case 'set_cell':
          case 'set_formula': {
            const addr = (cmd.cell || 'A1').toUpperCase();
            const coord = parseCellRef(addr);
            if (!coord) {
              sendResult(false, undefined, `Invalid cell address: ${addr}`);
              return;
            }
            const rawInput =
              cmd.action === 'set_formula'
                ? (cmd.formula || cmd.value || '').startsWith('=')
                  ? cmd.formula || cmd.value || ''
                  : `=${cmd.formula || cmd.value || ''}`
                : (cmd.value ?? '');

            const label = cmd.label || (rawInput.startsWith('=') ? `Formula ${addr}: ${rawInput}` : `Typing ${addr}`);
            setAgentStatus(label);

            // Ensure grid has room, then glide cursor & click
            updateActiveSheet((s) => ensureSheetBounds(s, coord.row, coord.col), false);
            await sleep(40);
            await moveAgentCursorToElement(`[data-cell-addr="${addr}"]`, label, true);
            setSelection({ start: coord, end: coord });
            setEditingCell(addr);

            // Live typing animation so the user visibly watches the formula/value being typed
            if (animate && rawInput.length > 0) {
              const stepSize = Math.max(1, Math.ceil(rawInput.length / 10));
              for (let i = stepSize; i < rawInput.length; i += stepSize) {
                setEditingValue(rawInput.slice(0, i));
                await sleep(32);
              }
            }
            setEditingValue(rawInput);
            if (animate) await sleep(110);

            commitCellValue(addr, rawInput);
            setEditingCell(null);
            pulseAddresses([addr]);
            await sleep(animate ? 160 : 20);

            const sheet = workbookRef.current?.sheets.find((s) => s.name === workbookRef.current?.activeSheet);
            const computed = sheet?.cells[addr]?.value ?? '';
            sendResult(true, { cell: addr, raw: rawInput, value: computed });
            return;
          }

          case 'format_range': {
            const rangeStr = cmd.range || cmd.cell || activeAddr;
            const addrs = expandRange(rangeStr);
            if (addrs.length === 0 || !cmd.style) {
              sendResult(false, undefined, 'Invalid range or missing style');
              return;
            }
            const first = parseCellRef(addrs[0])!;
            const last = parseCellRef(addrs[addrs.length - 1])!;
            const label = cmd.label || `Formatting ${rangeStr}`;
            setAgentStatus(label);
            await moveAgentCursorToElement(`[data-cell-addr="${addrs[0]}"]`, label, true);
            setSelection({ start: first, end: last });
            applyStyleToAddresses(addrs, cmd.style);
            pulseAddresses(addrs);
            if (animate) await sleep(220);
            sendResult(true, { range: rangeStr, style: cmd.style });
            return;
          }

          case 'expand_column': {
            const colIndex =
              typeof cmd.column === 'number'
                ? cmd.column
                : typeof cmd.column === 'string'
                  ? colLetterToIndex(cmd.column)
                  : selectionRef.current.start.col;
            if (colIndex < 0) {
              sendResult(false, undefined, `Invalid column: ${String(cmd.column)}`);
              return;
            }
            const colLetter = colIndexToLetter(colIndex);
            const label = cmd.label || `Expanding column ${colLetter}`;
            setAgentStatus(label);
            await moveAgentCursorToElement(`[data-col-header="${colIndex}"]`, label, true, true);
            if (typeof cmd.width === 'number' && cmd.width > 0) {
              handleResizeColumn(colIndex, Math.max(48, Math.min(480, Math.round(cmd.width))));
            } else {
              handleAutoFitColumn(colIndex);
            }
            if (animate) await sleep(220);
            sendResult(true, { column: colLetter });
            return;
          }

          case 'autofit_columns': {
            const label = cmd.label || 'Auto-fitting columns';
            setAgentStatus(label);
            await moveAgentCursorToElement(`[data-col-header="0"]`, label, true, true);
            handleAutoFitAllColumns();
            if (animate) await sleep(220);
            sendResult(true, { autofit: true });
            return;
          }

          case 'add_sheet': {
            const label = cmd.label || `Adding sheet ${cmd.newSheetName || ''}`.trim();
            setAgentStatus(label);
            handleAddSheet(cmd.newSheetName);
            if (animate) await sleep(180);
            sendResult(true, { activeSheet: workbookRef.current?.activeSheet });
            return;
          }

          case 'switch_sheet': {
            if (!cmd.sheetName) {
              sendResult(false, undefined, 'Missing sheetName');
              return;
            }
            handleSwitchSheet(cmd.sheetName);
            sendResult(true, { activeSheet: cmd.sheetName });
            return;
          }

          case 'save': {
            setAgentStatus(cmd.label || t('preview.excelEditor.agentSaving', { defaultValue: 'Saving workbook...' }));
            const ok = await handleSave();
            sendResult(ok, { saved: ok }, ok ? undefined : 'Failed to save workbook');
            return;
          }

          default:
            sendResult(false, undefined, `Unsupported action: ${String(cmd.action)}`);
        }
      } catch (err) {
        sendResult(false, undefined, err instanceof Error ? err.message : String(err));
      }
    },
    [
      activeAddr,
      applyStyleToAddresses,
      commitCellValue,
      handleAddSheet,
      handleAutoFitAllColumns,
      handleAutoFitColumn,
      handleResizeColumn,
      handleSave,
      handleSwitchSheet,
      moveAgentCursorToElement,
      pulseAddresses,
      t,
      updateActiveSheet,
    ]
  );

  useEffect(() => {
    const unsub = window.electronAPI?.onExcelWorkspaceCommand?.((cmd: ExcelAutomationCommand) => {
      if (!filePath) return;
      if (normalizePathKey(cmd.filePath) !== normalizePathKey(filePath)) return;
      void executeAutomationCommand(cmd);
    });
    return () => {
      unsub?.();
      if (hideCursorTimerRef.current) clearTimeout(hideCursorTimerRef.current);
    };
  }, [executeAutomationCommand, filePath]);

  if (loading) {
    return (
      <div className='h-full w-full flex items-center justify-center bg-bg-1'>
        <div className='flex flex-col items-center gap-10px'>
          <Spin size={30} />
          <span className='text-sm text-t-secondary'>
            {t('preview.excelEditor.loading', { defaultValue: 'Loading spreadsheet workspace...' })}
          </span>
        </div>
      </div>
    );
  }

  if (error || !workbook || !activeSheet) {
    return (
      <div className='h-full w-full flex flex-col items-center justify-center gap-12px bg-bg-1 p-16px text-center'>
        <div className='text-sm text-danger'>{error || 'Unable to open spreadsheet'}</div>
        <div className='flex items-center gap-8px'>
          <Button size='small' type='primary' onClick={() => void loadWorkbook()}>
            {t('common.retry', { defaultValue: 'Retry' })}
          </Button>
          {onSwitchToReadOnly && (
            <Button size='small' onClick={onSwitchToReadOnly}>
              {t('preview.excelEditor.switchToWatch', { defaultValue: 'Switch to Office Watch viewer' })}
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div ref={containerRef} className={styles.container} tabIndex={0} onKeyDown={handleContainerKeyDown}>
      <ExcelToolbar
        activeStyle={activeCell?.style}
        isDirty={isDirty}
        isSaving={isSaving}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        agentStatus={agentStatus}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onToggleStyle={handleToggleStyle}
        onSetAlign={handleSetAlign}
        onSetNumberFormat={handleSetNumberFormat}
        onAutoFitColumns={handleAutoFitAllColumns}
        onAddRow={handleAddRow}
        onAddColumn={handleAddColumn}
        onSave={() => void handleSave()}
        onSwitchToReadOnly={onSwitchToReadOnly}
      />

      <div className={styles.formulaBar}>
        <span className={styles.cellAddressBadge}>{activeAddr}</span>
        <span className={styles.fxLabel}>fx</span>
        <Input
          size='small'
          value={formulaBarValue}
          placeholder={t('preview.excelEditor.formulaPlaceholder', {
            defaultValue: 'Enter value or formula (e.g. =SUM(B2:B10))',
          })}
          onChange={(val) => {
            setFormulaBarValue(val);
            if (editingCell === activeAddr) setEditingValue(val);
          }}
          onPressEnter={() => {
            commitCellValue(activeAddr, formulaBarValue);
            setEditingCell(null);
          }}
          onBlur={() => {
            if (formulaBarValue !== (activeCell?.raw ?? '')) {
              commitCellValue(activeAddr, formulaBarValue);
            }
          }}
        />
      </div>

      <ExcelGrid
        sheet={activeSheet}
        selection={selection}
        editingCell={editingCell}
        editingValue={editingValue}
        pulsedCells={pulsedCells}
        viewportRef={viewportRef}
        onSelectCell={handleSelectCell}
        onStartEdit={handleStartEdit}
        onChangeEditValue={setEditingValue}
        onCommitEdit={handleCommitEdit}
        onCancelEdit={handleCancelEdit}
        onResizeColumn={handleResizeColumn}
        onAutoFitColumn={handleAutoFitColumn}
      />

      <div className={styles.sheetBar}>
        {workbook.sheets.map((s) => (
          <Button
            key={s.name}
            size='mini'
            type={s.name === workbook.activeSheet ? 'primary' : 'secondary'}
            onClick={() => handleSwitchSheet(s.name)}
          >
            {s.name}
          </Button>
        ))}
        <Button size='mini' type='text' icon={<Plus theme='outline' size='13' />} onClick={() => handleAddSheet()} />
      </div>

      <AgentCursorOverlay cursor={cursor} />
    </div>
  );
};

export default ExcelWorkspaceEditor;
