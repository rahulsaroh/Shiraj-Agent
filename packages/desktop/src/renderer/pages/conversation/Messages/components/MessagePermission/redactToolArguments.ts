/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

const SENSITIVE = /token|secret|password|passwd|api[_-]?key|authorization|cookie|credential|private[_-]?key/i;
const MAX_LENGTH = 8192;

/** Format an untrusted argument tree without invoking its getters or toJSON hooks. */
export function redactToolArguments(args: unknown): string {
  const ancestors = new WeakSet<object>();
  let remaining = 512;
  const visit = (value: unknown, depth: number): unknown => {
    if (typeof value === 'string') return value.length > MAX_LENGTH ? value.slice(0, MAX_LENGTH) + '…' : value;
    if (typeof value === 'bigint') return String(value);
    if (typeof value === 'function') return '…';
    if (!value || typeof value !== 'object') return value;
    if (ancestors.has(value)) return '↻';
    if (depth >= 10) return '…';
    ancestors.add(value);
    const array = Array.isArray(value);
    const result: Record<string, unknown> = Object.create(null);
    const items: unknown[] = [];
    const keys: string[] = [];
    for (const key in value) {
      if (!Object.hasOwn(value, key)) continue;
      keys.push(key);
      if (keys.length > remaining) break;
    }
    for (const key of array ? keys : keys.toSorted()) {
      if (--remaining < 0 || key.length > MAX_LENGTH) {
        if (array) items.push('…');
        else result['…'] = '…';
        break;
      }
      const child = SENSITIVE.test(key) ? '••••' : visit(Object.getOwnPropertyDescriptor(value, key)?.value, depth + 1);
      if (array) items.push(child);
      else result[key] = child;
    }
    ancestors.delete(value);
    return array ? items : result;
  };
  try {
    const json = JSON.stringify(visit(args, 0), null, 2) ?? '';
    return json.length > MAX_LENGTH ? json.slice(0, MAX_LENGTH - 2) + '\n…' : json;
  } catch {
    return '…';
  }
}
