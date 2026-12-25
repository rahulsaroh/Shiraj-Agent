/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { cleanTextForSpeech, splitIntoSentences, stripBracketedText } from '@/renderer/services/voice/KokoroTtsService';

describe('TTS bracket stripping', () => {
  it('strips words inside parentheses, square brackets, and curly braces', () => {
    expect(cleanTextForSpeech('Hello (whispered) world!')).toBe('Hello world!');
    expect(cleanTextForSpeech('Status [internal note] is ready.')).toBe('Status is ready.');
    expect(cleanTextForSpeech('Result {debug: true} confirmed.')).toBe('Result confirmed.');
  });

  it('strips nested and mixed bracket pairs completely', () => {
    expect(stripBracketedText('Before (outer (inner) text) after')).toBe('Before   after');
    expect(cleanTextForSpeech('Start (a [b {c} d] e) end.')).toBe('Start end.');
  });

  it('handles multiple bracketed sections and keeps punctuation clean', () => {
    expect(cleanTextForSpeech('First (skip one), second [skip two]; third {skip three}.')).toBe(
      'First, second; third.'
    );
    expect(splitIntoSentences('Done (see log). Ready [v2]! {ignored}')).toEqual(['Done.', 'Ready!']);
  });

  it('preserves markdown link labels while removing bracketed annotations', () => {
    expect(cleanTextForSpeech('Read [the docs](https://example.com) (updated today).')).toBe('Read the docs.');
  });

  it('removes stray unmatched bracket characters without dropping remaining speech', () => {
    expect(cleanTextForSpeech('Hello ( world')).toBe('Hello world');
    expect(cleanTextForSpeech('Value ] done')).toBe('Value done');
  });
});
