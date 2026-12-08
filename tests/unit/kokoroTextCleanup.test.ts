/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  cleanTextForSpeech,
  splitIntoSentences,
} from '../../packages/desktop/src/renderer/services/voice/KokoroTtsService';

describe('KokoroTtsService text utilities', () => {
  it('strips code fences, markdown links, and URLs for natural speech', () => {
    const raw = 'Check [the docs](https://example.com) and run:\n```ts\nconsole.log(1)\n```\nDone!';
    const cleaned = cleanTextForSpeech(raw);
    expect(cleaned).not.toContain('```');
    expect(cleaned).not.toContain('https://example.com');
    expect(cleaned).toContain('Check the docs and run:');
    expect(cleaned).toContain('Code block omitted.');
    expect(cleaned).toContain('Done!');
  });

  it('splits cleaned text into sentences', () => {
    const sentences = splitIntoSentences('Hello sir. Systems are online! Ready when you are?');
    expect(sentences).toEqual(['Hello sir.', 'Systems are online!', 'Ready when you are?']);
  });
});
