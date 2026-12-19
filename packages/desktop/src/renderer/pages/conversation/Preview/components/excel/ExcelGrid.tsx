/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  colIndexToLetter,
  formatCellDisplayValue,
  formatCellRef,
  type CellCoord,
  type ExcelSheetData,
} from '@/common/excelWorkspace';
import { Input } from '@arco-design/web-react';
import React, { useCallback, useRef } from 'react';
import styles from './ExcelWorkspace.module.css';

export type SelectionRange = {
  start: CellCoord;
  end: CellCoord;
};

type ExcelGridProps = {
  sheet: ExcelSheetData;
  selection: SelectionRange;
  editingCell: string | null;
  editingValue: string;
  pulsedCells: Record<string, number>;
  viewportRef: React.RefObject<HTMLDivElement | null>;
  onSelectCell: (coord: CellCoord, extend?: boolean) => void;
  onStartEdit: (addr: string, initialValue?: string) => void;
  onChangeEditValue: (value: string) => void;
  onCommitEdit: (moveDir?: 'down' | 'right' | 'none') => void;
  onCancelEdit: () => void;
  onResizeColumn: (col: number, width: number) => void;
  onAutoFitColumn: (col: number) => void;
};

const DEFAULT_COL_WIDTH = 112;
const MIN_COL_WIDTH = 48;
const MAX_COL_WIDTH = 480;

function isCoordInRange(row: number, col: number, range: SelectionRange): boolean {
  const minR = Math.min(range.start.row, range.end.row);
  const maxR = Math.max(range.start.row, range.end.row);
  const minC = Math.min(range.start.col, range.end.col);
  const maxC = Math.max(range.start.col, range.end.col);
  return row >= minR && row <= maxR && col >= minC && col <= maxC;
}

const ExcelGrid: React.FC<ExcelGridProps> = ({
  sheet,
  selection,
  editingCell,
  editingValue,
  pulsedCells,
  viewportRef,
  onSelectCell,
  onStartEdit,
  onChangeEditValue,
  onCommitEdit,
  onCancelEdit,
  onResizeColumn,
  onAutoFitColumn,
}) => {
  const draggingSelectionRef = useRef(false);

  const handleColResizeMouseDown = useCallback(
    (e: React.MouseEvent, colIndex: number) => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startWidth = sheet.colWidths[colIndex] ?? DEFAULT_COL_WIDTH;

      const handleMove = (moveEvent: MouseEvent) => {
        const delta = moveEvent.clientX - startX;
        const nextWidth = Math.max(MIN_COL_WIDTH, Math.min(MAX_COL_WIDTH, Math.round(startWidth + delta)));
        onResizeColumn(colIndex, nextWidth);
      };

      const handleUp = () => {
        window.removeEventListener('mousemove', handleMove);
        window.removeEventListener('mouseup', handleUp);
      };

      window.addEventListener('mousemove', handleMove);
      window.addEventListener('mouseup', handleUp);
    },
    [onResizeColumn, sheet.colWidths]
  );

  const handleMouseUp = useCallback(() => {
    draggingSelectionRef.current = false;
  }, []);

  const rowIndices = Array.from({ length: sheet.rowCount }, (_, i) => i);
  const colIndices = Array.from({ length: sheet.colCount }, (_, i) => i);

  const activeRow = selection.start.row;
  const activeCol = selection.start.col;

  return (
    <div ref={viewportRef} className={styles.gridViewport} onMouseUp={handleMouseUp}>
      <table className={styles.table}>
        <colgroup>
          <col style={{ width: '44px' }} />
          {colIndices.map((c) => (
            <col key={c} style={{ width: `${sheet.colWidths[c] ?? DEFAULT_COL_WIDTH}px` }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th className={styles.cornerHeader} />
            {colIndices.map((c) => {
              const isColActive =
                c >= Math.min(selection.start.col, selection.end.col) &&
                c <= Math.max(selection.start.col, selection.end.col);
              return (
                <th
                  key={c}
                  data-col-header={c}
                  className={`${styles.colHeader} ${isColActive ? styles.colHeaderActive : ''}`}
                >
                  {colIndexToLetter(c)}
                  <div
                    className={styles.colResizeHandle}
                    onMouseDown={(e) => handleColResizeMouseDown(e, c)}
                    onDoubleClick={() => onAutoFitColumn(c)}
                  />
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rowIndices.map((r) => {
            const isRowActive =
              r >= Math.min(selection.start.row, selection.end.row) &&
              r <= Math.max(selection.start.row, selection.end.row);
            return (
              <tr key={r}>
                <td className={`${styles.rowHeader} ${isRowActive ? styles.rowHeaderActive : ''}`}>{r + 1}</td>
                {colIndices.map((c) => {
                  const addr = formatCellRef(r, c);
                  const cell = sheet.cells[addr];
                  const isSelected = r === activeRow && c === activeCol;
                  const inRange = isCoordInRange(r, c, selection);
                  const isEditing = editingCell === addr;
                  const pulseKey = pulsedCells[addr];

                  const cellStyle: React.CSSProperties = {
                    fontWeight: cell?.style?.bold ? 700 : undefined,
                    fontStyle: cell?.style?.italic ? 'italic' : undefined,
                    textDecoration: cell?.style?.underline ? 'underline' : undefined,
                    color: cell?.style?.textColor || undefined,
                    backgroundColor: cell?.style?.bgColor || undefined,
                    textAlign: cell?.style?.align ?? (typeof cell?.value === 'number' ? 'right' : 'left'),
                  };

                  const classNames = [
                    styles.cell,
                    inRange && !isSelected ? styles.cellInRange : '',
                    isSelected ? styles.cellSelected : '',
                    pulseKey ? styles.cellAgentPulse : '',
                  ]
                    .filter(Boolean)
                    .join(' ');

                  return (
                    <td
                      key={c}
                      data-cell-addr={addr}
                      className={classNames}
                      style={cellStyle}
                      onMouseDown={(e) => {
                        if (isEditing) return;
                        draggingSelectionRef.current = true;
                        onSelectCell({ row: r, col: c }, e.shiftKey);
                      }}
                      onMouseEnter={() => {
                        if (draggingSelectionRef.current && !isEditing) {
                          onSelectCell({ row: r, col: c }, true);
                        }
                      }}
                      onDoubleClick={() => onStartEdit(addr)}
                    >
                      {isEditing ? (
                        <div className={styles.cellInlineEditor}>
                          <Input
                            autoFocus
                            size='mini'
                            value={editingValue}
                            onChange={onChangeEditValue}
                            onBlur={() => onCommitEdit('none')}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                onCommitEdit('down');
                              } else if (e.key === 'Tab') {
                                e.preventDefault();
                                onCommitEdit('right');
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                onCancelEdit();
                              }
                            }}
                          />
                        </div>
                      ) : (
                        <span>{cell ? formatCellDisplayValue(cell.value, cell.style) : ''}</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

export default ExcelGrid;
