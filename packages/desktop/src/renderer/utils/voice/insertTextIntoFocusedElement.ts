/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

export type InsertTextResult = {
  inserted: boolean;
  targetType: 'textarea' | 'input' | 'contenteditable' | 'clipboard' | 'none';
  targetElement: HTMLElement | null;
};

/**
 * Returns true if the given element is an editable text field that can accept dictated text.
 */
export function isEditableElement(el: Element | null): el is HTMLElement {
  if (!el || !(el instanceof HTMLElement)) {
    return false;
  }
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') {
    return false;
  }
  if (el instanceof HTMLTextAreaElement) {
    return !el.readOnly;
  }
  if (el instanceof HTMLInputElement) {
    const type = (el.type || 'text').toLowerCase();
    return !el.readOnly && !NON_TEXT_INPUT_TYPES.has(type);
  }
  if (el.isContentEditable) {
    return true;
  }
  return false;
}

/**
 * Finds the best fallback editable element on the current page when nothing is focused.
 */
export function findFallbackEditableElement(root: Document = document): HTMLElement | null {
  const candidates = Array.from(
    root.querySelectorAll('textarea, [contenteditable="true"], input[type="text"], input:not([type])')
  );
  for (let i = candidates.length - 1; i >= 0; i--) {
    const el = candidates[i];
    if (!isEditableElement(el)) {
      continue;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return el;
    }
  }
  return null;
}

function formatWithSmartSpacing(before: string, after: string, text: string): string {
  const trimmed = text.trim();
  if (!trimmed) {
    return '';
  }
  const needsLeadingSpace = before.length > 0 && !/[\s([{"'`/-]$/.test(before);
  const needsTrailingSpace = after.length > 0 && !/^[\s.,!?;:)\]}"'`/-]/.test(after);
  return `${needsLeadingSpace ? ' ' : ''}${trimmed}${needsTrailingSpace ? ' ' : ''}`;
}

function setNativeInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor?.set) {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }
}

/**
 * Inserts dictated text into the currently focused (or fallback) editable element,
 * firing React-compatible input events so controlled components update immediately.
 */
export async function insertTextIntoFocusedElement(
  rawText: string,
  preferredTarget?: HTMLElement | null
): Promise<InsertTextResult> {
  const text = rawText.trim();
  if (!text) {
    return { inserted: false, targetType: 'none', targetElement: null };
  }

  const active = document.activeElement;
  let target: HTMLElement | null = null;

  if (isEditableElement(active)) {
    target = active;
  } else if (preferredTarget && document.contains(preferredTarget) && isEditableElement(preferredTarget)) {
    target = preferredTarget;
    target.focus();
  } else {
    target = findFallbackEditableElement(document);
    if (target) {
      target.focus();
    }
  }

  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    const start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? target.value.length;
    const before = target.value.slice(0, start);
    const after = target.value.slice(end);
    const formatted = formatWithSmartSpacing(before, after, text);
    const nextValue = `${before}${formatted}${after}`;
    const nextCursor = before.length + formatted.length;

    setNativeInputValue(target, nextValue);
    try {
      target.setSelectionRange(nextCursor, nextCursor);
    } catch {
      // Some input types (e.g., email) do not support setSelectionRange
    }
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));

    return {
      inserted: true,
      targetType: target instanceof HTMLTextAreaElement ? 'textarea' : 'input',
      targetElement: target,
    };
  }

  if (target && target.isContentEditable) {
    const selection = window.getSelection();
    const formatted = `${text} `;
    let insertedViaCommand = false;

    try {
      insertedViaCommand = document.execCommand('insertText', false, formatted);
    } catch {
      insertedViaCommand = false;
    }

    if (!insertedViaCommand && selection) {
      const range = selection.rangeCount > 0 ? selection.getRangeAt(0) : document.createRange();
      if (selection.rangeCount === 0) {
        range.selectNodeContents(target);
        range.collapse(false);
      }
      range.deleteContents();
      const textNode = document.createTextNode(formatted);
      range.insertNode(textNode);
      range.setStartAfter(textNode);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
      target.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          inputType: 'insertText',
          data: formatted,
        })
      );
    }

    return {
      inserted: true,
      targetType: 'contenteditable',
      targetElement: target,
    };
  }

  // Fallback: copy to clipboard when no editable element exists on screen
  try {
    await navigator.clipboard.writeText(text);
    return { inserted: true, targetType: 'clipboard', targetElement: null };
  } catch {
    return { inserted: false, targetType: 'none', targetElement: null };
  }
}

/**
 * Triggers an Enter keydown event on the target element to submit a chat message when auto-send is enabled.
 */
export function triggerEnterSubmit(target: HTMLElement | null): void {
  if (!target) {
    return;
  }
  const eventInit: KeyboardEventInit = {
    key: 'Enter',
    code: 'Enter',
    keyCode: 13,
    which: 13,
    bubbles: true,
    cancelable: true,
  };
  target.dispatchEvent(new KeyboardEvent('keydown', eventInit));
  target.dispatchEvent(new KeyboardEvent('keypress', eventInit));
  target.dispatchEvent(new KeyboardEvent('keyup', eventInit));
}
