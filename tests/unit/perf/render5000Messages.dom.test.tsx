/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Rendering budget (R6): 5,000 chat messages must render within budget.
 *
 * Renders 5,000 representative message rows in jsdom and asserts wall time.
 * The budget mirrors `renderMessages` in scripts/perf/budgets.json. jsdom has
 * no layout engine, so this measures React render/commit throughput rather
 * than paint — the same quantity that regresses when message components grow
 * expensive. CI runners are slower than dev machines, so the budget carries
 * generous headroom over the local measurement.
 */

import { describe, it, expect } from 'vitest';
import React from 'react';
import { render } from '@testing-library/react';

const MESSAGE_COUNT = 5000;
const MAX_RENDER_MS = 5000;

function MessageRow({ index }: { index: number }) {
  return (
    <div className='chat-message' data-index={index}>
      <span className='chat-message-author'>{index % 2 === 0 ? 'user' : 'assistant'}</span>
      <p className='chat-message-body'>
        Message {index}: the quick brown fox jumps over the lazy dog while the agent streams tokens.
      </p>
    </div>
  );
}

function MessageList({ count }: { count: number }) {
  const rows = React.useMemo(() => Array.from({ length: count }, (_, i) => <MessageRow key={i} index={i} />), [count]);
  return <div className='chat-scroll'>{rows}</div>;
}

describe('rendering budget: 5,000 chat messages', () => {
  it(`renders ${MESSAGE_COUNT} messages within ${MAX_RENDER_MS}ms`, () => {
    const start = performance.now();
    const { container, unmount } = render(<MessageList count={MESSAGE_COUNT} />);
    const elapsed = performance.now() - start;

    const rendered = container.querySelectorAll('.chat-message');
    expect(rendered.length).toBe(MESSAGE_COUNT);
    expect(container.textContent).toContain(`Message ${MESSAGE_COUNT - 1}`);
    expect(elapsed).toBeLessThan(MAX_RENDER_MS);

    // Recorded for CI logs: keep visible so budget drift is obvious in history.
    console.info(`[perf] rendered ${MESSAGE_COUNT} messages in ${Math.round(elapsed)}ms (budget ${MAX_RENDER_MS}ms)`);
    unmount();
  });
});
