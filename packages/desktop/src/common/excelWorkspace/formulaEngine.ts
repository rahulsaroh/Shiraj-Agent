/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ExcelCellData, ExcelCellStyle, ExcelSheetData } from './types';

export type CellCoord = {
  row: number; // 0-based
  col: number; // 0-based
};

/**
 * Convert a 0-based column index to Excel column letters (0 -> 'A', 25 -> 'Z', 26 -> 'AA').
 */
export function colIndexToLetter(col: number): string {
  let n = col + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

/**
 * Convert Excel column letters to a 0-based column index ('A' -> 0, 'AA' -> 26).
 */
export function colLetterToIndex(letters: string): number {
  const upper = letters.trim().toUpperCase();
  let col = 0;
  for (let i = 0; i < upper.length; i++) {
    const code = upper.charCodeAt(i);
    if (code < 65 || code > 90) return -1;
    col = col * 26 + (code - 64);
  }
  return col - 1;
}

/**
 * Format 0-based (row, col) to an A1-style address.
 */
export function formatCellRef(row: number, col: number): string {
  return `${colIndexToLetter(col)}${row + 1}`;
}

/**
 * Parse an A1-style address (optionally with '$' anchors like '$B$12') into 0-based coords.
 */
export function parseCellRef(ref: string): CellCoord | null {
  const match = ref
    .trim()
    .toUpperCase()
    .match(/^\$?([A-Z]+)\$?(\d+)$/);
  if (!match) return null;
  const col = colLetterToIndex(match[1]);
  const row = Number.parseInt(match[2], 10) - 1;
  if (col < 0 || row < 0 || !Number.isFinite(row)) return null;
  return { row, col };
}

/**
 * Expand a single cell or A1:B5 range into normalized cell addresses.
 */
export function expandRange(rangeStr: string): string[] {
  const trimmed = rangeStr.trim().toUpperCase();
  if (!trimmed.includes(':')) {
    const single = parseCellRef(trimmed);
    return single ? [formatCellRef(single.row, single.col)] : [];
  }
  const [startRaw, endRaw] = trimmed.split(':');
  const start = parseCellRef(startRaw);
  const end = parseCellRef(endRaw);
  if (!start || !end) return [];

  const minRow = Math.min(start.row, end.row);
  const maxRow = Math.max(start.row, end.row);
  const minCol = Math.min(start.col, end.col);
  const maxCol = Math.max(start.col, end.col);

  const refs: string[] = [];
  for (let r = minRow; r <= maxRow; r++) {
    for (let c = minCol; c <= maxCol; c++) {
      refs.push(formatCellRef(r, c));
    }
  }
  return refs;
}

/**
 * Parse a literal input string into a typed primitive value.
 */
export function parseLiteralValue(raw: string): string | number | boolean | null {
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  if (trimmed.toUpperCase() === 'TRUE') return true;
  if (trimmed.toUpperCase() === 'FALSE') return false;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return num;
  }
  return raw;
}

type EvalContext = {
  getCellValue: (addr: string) => string | number | boolean | null;
};

function isFormulaError(val: unknown): val is string {
  return typeof val === 'string' && val.startsWith('#') && (val.endsWith('!') || val.endsWith('?'));
}

function toNumber(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'string') {
    const cleaned = val.trim().replace(/[$,%]/g, '');
    if (cleaned === '') return 0;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function splitTopLevelArgs(argStr: string): string[] {
  const args: string[] = [];
  let current = '';
  let depth = 0;
  let inQuotes = false;

  for (let i = 0; i < argStr.length; i++) {
    const ch = argStr[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
    } else if (!inQuotes && ch === '(') {
      depth++;
      current += ch;
    } else if (!inQuotes && ch === ')') {
      depth--;
      current += ch;
    } else if (!inQuotes && depth === 0 && ch === ',') {
      args.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim() !== '' || args.length > 0) {
    args.push(current.trim());
  }
  return args;
}

function collectArgValues(args: string[], ctx: EvalContext): Array<string | number | boolean | null> {
  const values: Array<string | number | boolean | null> = [];
  for (const arg of args) {
    if (!arg) continue;
    if (/^\$?[A-Z]+\$?\d+:\$?[A-Z]+\$?\d+$/i.test(arg)) {
      for (const ref of expandRange(arg)) {
        values.push(ctx.getCellValue(ref));
      }
    } else {
      values.push(evaluateExpr(arg, ctx));
    }
  }
  return values;
}

function collectNumericValues(args: string[], ctx: EvalContext): number[] {
  const nums: number[] = [];
  for (const v of collectArgValues(args, ctx)) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      nums.push(v);
    } else if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v.trim().replace(/[$,%]/g, ''));
      if (Number.isFinite(n)) nums.push(n);
    }
  }
  return nums;
}

function matchesCriterion(val: string | number | boolean | null, criterion: string | number | boolean | null): boolean {
  if (typeof criterion === 'string') {
    const c = criterion.trim();
    const opMatch = c.match(/^(>=|<=|<>|!=|>|<|=)(.*)$/);
    if (opMatch) {
      const op = opMatch[1];
      const rhsRaw = opMatch[2].trim();
      const rhsNum = Number(rhsRaw);
      const lhsNum = toNumber(val);
      if (Number.isFinite(rhsNum) && rhsRaw !== '') {
        if (op === '>') return lhsNum > rhsNum;
        if (op === '>=') return lhsNum >= rhsNum;
        if (op === '<') return lhsNum < rhsNum;
        if (op === '<=') return lhsNum <= rhsNum;
        if (op === '=') return lhsNum === rhsNum;
        if (op === '<>' || op === '!=') return lhsNum !== rhsNum;
      }
      const lhsStr = String(val ?? '').toLowerCase();
      const rhsStr = rhsRaw.toLowerCase();
      if (op === '=') return lhsStr === rhsStr;
      if (op === '<>' || op === '!=') return lhsStr !== rhsStr;
    }
    return String(val ?? '').toLowerCase() === c.toLowerCase();
  }
  return val === criterion;
}

function evaluateFunction(name: string, argStr: string, ctx: EvalContext): string | number | boolean | null {
  const fn = name.toUpperCase();
  const args = splitTopLevelArgs(argStr);

  switch (fn) {
    case 'SUM':
      return collectNumericValues(args, ctx).reduce((acc, n) => acc + n, 0);
    case 'AVERAGE':
    case 'AVG': {
      const nums = collectNumericValues(args, ctx);
      return nums.length === 0 ? '#DIV/0!' : nums.reduce((a, b) => a + b, 0) / nums.length;
    }
    case 'MIN': {
      const nums = collectNumericValues(args, ctx);
      return nums.length === 0 ? 0 : Math.min(...nums);
    }
    case 'MAX': {
      const nums = collectNumericValues(args, ctx);
      return nums.length === 0 ? 0 : Math.max(...nums);
    }
    case 'COUNT':
      return collectNumericValues(args, ctx).length;
    case 'COUNTA':
      return collectArgValues(args, ctx).filter((v) => v !== null && v !== '').length;
    case 'ROUND': {
      const num = toNumber(evaluateExpr(args[0] ?? '0', ctx));
      const digits = Math.trunc(toNumber(evaluateExpr(args[1] ?? '0', ctx)));
      const factor = 10 ** digits;
      return Math.round(num * factor) / factor;
    }
    case 'ABS':
      return Math.abs(toNumber(evaluateExpr(args[0] ?? '0', ctx)));
    case 'SQRT': {
      const num = toNumber(evaluateExpr(args[0] ?? '0', ctx));
      return num < 0 ? '#NUM!' : Math.sqrt(num);
    }
    case 'IF': {
      const cond = evaluateExpr(args[0] ?? 'FALSE', ctx);
      const truthy =
        typeof cond === 'boolean'
          ? cond
          : typeof cond === 'number'
            ? cond !== 0
            : String(cond).toUpperCase() === 'TRUE';
      return truthy ? evaluateExpr(args[1] ?? 'TRUE', ctx) : evaluateExpr(args[2] ?? 'FALSE', ctx);
    }
    case 'CONCAT':
    case 'CONCATENATE':
      return collectArgValues(args, ctx)
        .map((v) => (v === null ? '' : String(v)))
        .join('');
    case 'LEN':
      return String(evaluateExpr(args[0] ?? '', ctx) ?? '').length;
    case 'UPPER':
      return String(evaluateExpr(args[0] ?? '', ctx) ?? '').toUpperCase();
    case 'LOWER':
      return String(evaluateExpr(args[0] ?? '', ctx) ?? '').toLowerCase();
    case 'COUNTIF': {
      if (args.length < 2) return '#VALUE!';
      const refs = expandRange(args[0]);
      const criterion = evaluateExpr(args[1], ctx);
      let count = 0;
      for (const ref of refs) {
        if (matchesCriterion(ctx.getCellValue(ref), criterion)) count++;
      }
      return count;
    }
    case 'SUMIF': {
      if (args.length < 2) return '#VALUE!';
      const condRefs = expandRange(args[0]);
      const criterion = evaluateExpr(args[1], ctx);
      const sumRefs = args[2] ? expandRange(args[2]) : condRefs;
      let total = 0;
      for (let i = 0; i < condRefs.length; i++) {
        if (matchesCriterion(ctx.getCellValue(condRefs[i]), criterion)) {
          total += toNumber(ctx.getCellValue(sumRefs[i] ?? condRefs[i]));
        }
      }
      return total;
    }
    default:
      return `#NAME?`;
  }
}

function findTopLevelOperator(expr: string, ops: string[]): { index: number; op: string } | null {
  let depth = 0;
  let inQuotes = false;
  // Scan right-to-left for left-associative evaluation
  for (let i = expr.length - 1; i >= 0; i--) {
    const ch = expr[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) continue;
    if (ch === ')') {
      depth++;
      continue;
    }
    if (ch === '(') {
      depth--;
      continue;
    }
    if (depth !== 0) continue;

    for (const op of ops) {
      const start = i - op.length + 1;
      if (start >= 0 && expr.slice(start, i + 1) === op) {
        // Avoid treating unary +/- at the start or right after another operator as binary
        if ((op === '+' || op === '-') && start === 0) continue;
        if (op === '+' || op === '-') {
          const prev = expr.slice(0, start).trimEnd();
          const lastChar = prev[prev.length - 1];
          if (!prev || ['+', '-', '*', '/', '^', '(', ',', '=', '<', '>', '!'].includes(lastChar)) {
            continue;
          }
        }
        return { index: start, op };
      }
    }
  }
  return null;
}

function evaluateExpr(rawExpr: string, ctx: EvalContext): string | number | boolean | null {
  const expr = rawExpr.trim();
  if (!expr) return '';

  // Strip enclosing balanced parentheses
  if (expr.startsWith('(') && expr.endsWith(')')) {
    let depth = 0;
    let balanced = true;
    for (let i = 0; i < expr.length - 1; i++) {
      if (expr[i] === '(') depth++;
      else if (expr[i] === ')') depth--;
      if (depth === 0) {
        balanced = false;
        break;
      }
    }
    if (balanced) return evaluateExpr(expr.slice(1, -1), ctx);
  }

  // String literal
  if (expr.startsWith('"') && expr.endsWith('"') && expr.length >= 2) {
    return expr.slice(1, -1).replace(/""/g, '"');
  }

  // Comparison operators (lowest precedence)
  const cmp = findTopLevelOperator(expr, ['>=', '<=', '<>', '!=', '=', '>', '<']);
  if (cmp) {
    const left = evaluateExpr(expr.slice(0, cmp.index), ctx);
    const right = evaluateExpr(expr.slice(cmp.index + cmp.op.length), ctx);
    const bothNumeric = typeof left === 'number' && typeof right === 'number';
    switch (cmp.op) {
      case '=':
        return bothNumeric ? left === right : String(left ?? '') === String(right ?? '');
      case '<>':
      case '!=':
        return bothNumeric ? left !== right : String(left ?? '') !== String(right ?? '');
      case '>':
        return toNumber(left) > toNumber(right);
      case '>=':
        return toNumber(left) >= toNumber(right);
      case '<':
        return toNumber(left) < toNumber(right);
      case '<=':
        return toNumber(left) <= toNumber(right);
      default:
        return false;
    }
  }

  // String concatenation '&'
  const concatOp = findTopLevelOperator(expr, ['&']);
  if (concatOp) {
    const left = evaluateExpr(expr.slice(0, concatOp.index), ctx);
    const right = evaluateExpr(expr.slice(concatOp.index + 1), ctx);
    return `${left ?? ''}${right ?? ''}`;
  }

  // Addition / Subtraction
  const addSub = findTopLevelOperator(expr, ['+', '-']);
  if (addSub) {
    const rawLeft = evaluateExpr(expr.slice(0, addSub.index), ctx);
    if (isFormulaError(rawLeft)) return rawLeft;
    const rawRight = evaluateExpr(expr.slice(addSub.index + 1), ctx);
    if (isFormulaError(rawRight)) return rawRight;
    const left = toNumber(rawLeft);
    const right = toNumber(rawRight);
    return addSub.op === '+' ? left + right : left - right;
  }

  // Multiplication / Division
  const mulDiv = findTopLevelOperator(expr, ['*', '/']);
  if (mulDiv) {
    const rawLeft = evaluateExpr(expr.slice(0, mulDiv.index), ctx);
    if (isFormulaError(rawLeft)) return rawLeft;
    const rawRight = evaluateExpr(expr.slice(mulDiv.index + 1), ctx);
    if (isFormulaError(rawRight)) return rawRight;
    const left = toNumber(rawLeft);
    const right = toNumber(rawRight);
    if (mulDiv.op === '/') {
      if (right === 0) return '#DIV/0!';
      return left / right;
    }
    return left * right;
  }

  // Exponentiation
  const powOp = findTopLevelOperator(expr, ['^']);
  if (powOp) {
    const rawLeft = evaluateExpr(expr.slice(0, powOp.index), ctx);
    if (isFormulaError(rawLeft)) return rawLeft;
    const rawRight = evaluateExpr(expr.slice(powOp.index + 1), ctx);
    if (isFormulaError(rawRight)) return rawRight;
    return toNumber(rawLeft) ** toNumber(rawRight);
  }

  // Unary +/-
  if (expr.startsWith('-')) return -toNumber(evaluateExpr(expr.slice(1), ctx));
  if (expr.startsWith('+')) return toNumber(evaluateExpr(expr.slice(1), ctx));

  // Function call e.g. SUM(A1:A5)
  const fnMatch = expr.match(/^([A-Z_][A-Z0-9_]*)\(([\s\S]*)\)$/i);
  if (fnMatch) {
    return evaluateFunction(fnMatch[1], fnMatch[2], ctx);
  }

  // Cell reference
  const ref = parseCellRef(expr);
  if (ref) {
    return ctx.getCellValue(formatCellRef(ref.row, ref.col));
  }

  // Numeric or boolean literal
  return parseLiteralValue(expr);
}

/**
 * Recalculate all formulas in a sheet with cycle protection.
 */
export function recalculateSheet(sheet: ExcelSheetData): ExcelSheetData {
  const nextCells: Record<string, ExcelCellData> = {};
  for (const [addr, cell] of Object.entries(sheet.cells)) {
    nextCells[addr.toUpperCase()] = { ...cell };
  }

  const resolved = new Map<string, string | number | boolean | null>();
  const visiting = new Set<string>();

  const evalCell = (addr: string): string | number | boolean | null => {
    const key = addr.toUpperCase();
    if (resolved.has(key)) return resolved.get(key) ?? '';
    const cell = nextCells[key];
    if (!cell) return '';

    const raw = cell.raw ?? '';
    if (!raw.startsWith('=')) {
      const literal = parseLiteralValue(raw);
      resolved.set(key, literal);
      cell.value = literal;
      delete cell.formula;
      return literal;
    }

    if (visiting.has(key)) {
      return '#CYCLE!';
    }
    visiting.add(key);
    try {
      const formulaBody = raw.slice(1);
      cell.formula = formulaBody;
      const val = evaluateExpr(formulaBody, { getCellValue: evalCell });
      resolved.set(key, val);
      cell.value = val;
      return val;
    } catch {
      resolved.set(key, '#ERROR!');
      cell.value = '#ERROR!';
      return '#ERROR!';
    } finally {
      visiting.delete(key);
    }
  };

  for (const addr of Object.keys(nextCells)) {
    evalCell(addr);
  }

  return {
    ...sheet,
    cells: nextCells,
  };
}

/**
 * Format a computed cell value for display using optional number format style.
 */
export function formatCellDisplayValue(value: string | number | boolean | null, style?: ExcelCellStyle): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number' && Number.isFinite(value)) {
    switch (style?.numberFormat) {
      case 'currency':
        return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);
      case 'percent':
        return `${(value * 100).toFixed(1)}%`;
      case 'number':
        return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value);
      default:
        return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
    }
  }
  return String(value);
}
