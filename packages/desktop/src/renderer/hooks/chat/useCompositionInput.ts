import { useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';

/** Continue a numbered item, or remove the empty marker to end a list. */
export const continueNumberedList = (event: KeyboardEvent, onChange: (value: string) => void): boolean => {
  const input = event.currentTarget;
  if (
    event.key !== 'Enter' ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    !(input instanceof HTMLTextAreaElement) ||
    input.disabled ||
    input.readOnly ||
    input.selectionStart !== input.selectionEnd
  ) {
    return false;
  }

  const { value, selectionStart: caret } = input;
  const before = value.slice(0, caret);
  const after = value.slice(caret);
  const lineStart = before.lastIndexOf('\n') + 1;
  const item = /^([\t ]*)(\d{1,9})([.)])[\t ]+(.*)$/.exec(before.slice(lineStart));
  if (!item) return false;

  const [, indent, number, marker, text] = item;
  const empty = !text.trim() && !after.split('\n', 1)[0].trim();
  const nextLine = empty ? before.slice(0, lineStart) : `${before}\n${indent}${Number(number) + 1}${marker} `;
  event.preventDefault();
  onChange(nextLine + after);
  requestAnimationFrame(() => {
    if (input.value === nextLine + after) input.setSelectionRange(nextLine.length, nextLine.length);
  });
  return true;
};

// Touch-first devices (phones, tablets) have no practical Shift+Enter on the
// on-screen keyboard, so Enter must insert a newline there; the send button sends.
// Viewport width is deliberately not used: narrow desktop windows keep Enter-to-send.
const isTouchPrimaryInput = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(hover: none) and (pointer: coarse)').matches;

/**
 * 共享的输入法合成事件处理hook
 * 消除SendBox组件和GUID页面中的IME处理重复代码
 */
export const useCompositionInput = () => {
  const isComposing = useRef(false);
  const [isComposingState, setIsComposingState] = useState(false);

  const compositionHandlers = {
    onCompositionStartCapture: () => {
      isComposing.current = true;
      setIsComposingState(true);
    },
    onCompositionEndCapture: () => {
      isComposing.current = false;
      setIsComposingState(false);
    },
  };

  const createKeyDownHandler = (onEnterPress: () => void, onKeyDownIntercept?: (e: React.KeyboardEvent) => boolean) => {
    return (e: React.KeyboardEvent) => {
      // Safari can dispatch compositionend before the keydown that confirms
      // the IME candidate, so the ref may already be false at this point.
      if (isComposing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
      if (onKeyDownIntercept?.(e)) return;
      if (e.key === 'Enter' && !e.shiftKey) {
        if (isTouchPrimaryInput()) return;
        e.preventDefault();
        onEnterPress();
      }
    };
  };

  return {
    isComposing,
    isComposingState,
    compositionHandlers,
    createKeyDownHandler,
  };
};
