/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { insertTextIntoFocusedElement, isEditableElement } from '@/renderer/utils/voice/insertTextIntoFocusedElement';

describe('insertTextIntoFocusedElement', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('inserts text at cursor position in focused textarea with smart spacing and fires input event', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Hello world';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.setSelectionRange(5, 5);

    const onInput = vi.fn();
    textarea.addEventListener('input', onInput);

    const result = await insertTextIntoFocusedElement('there');

    expect(result.inserted).toBe(true);
    expect(result.targetType).toBe('textarea');
    expect(textarea.value).toBe('Hello there world');
    expect(onInput).toHaveBeenCalledTimes(1);
  });

  it('inserts text into focused text input', async () => {
    const input = document.createElement('input');
    input.type = 'text';
    document.body.appendChild(input);
    input.focus();

    const result = await insertTextIntoFocusedElement('search query');

    expect(result.inserted).toBe(true);
    expect(result.targetType).toBe('input');
    expect(input.value).toBe('search query');
  });

  it('uses preferredTarget when focus shifted away to a non-editable button', async () => {
    const textarea = document.createElement('textarea');
    document.body.appendChild(textarea);
    const button = document.createElement('button');
    document.body.appendChild(button);
    button.focus();

    const result = await insertTextIntoFocusedElement('dictated message', textarea);

    expect(result.inserted).toBe(true);
    expect(result.targetType).toBe('textarea');
    expect(textarea.value).toBe('dictated message');
    expect(document.activeElement).toBe(textarea);
  });

  it('identifies disabled or readonly fields as non-editable', () => {
    const disabledInput = document.createElement('input');
    disabledInput.disabled = true;
    expect(isEditableElement(disabledInput)).toBe(false);

    const readonlyTextarea = document.createElement('textarea');
    readonlyTextarea.readOnly = true;
    expect(isEditableElement(readonlyTextarea)).toBe(false);

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    expect(isEditableElement(checkbox)).toBe(false);
  });

  it('falls back to clipboard when no editable element exists', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: { writeText },
    });

    const result = await insertTextIntoFocusedElement('copied text');

    expect(result.inserted).toBe(true);
    expect(result.targetType).toBe('clipboard');
    expect(writeText).toHaveBeenCalledWith('copied text');
  });
});
