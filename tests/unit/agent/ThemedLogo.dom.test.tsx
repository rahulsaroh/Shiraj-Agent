/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ThemedLogo from '@/renderer/components/agent/ThemedLogo';

describe('ThemedLogo fallback', () => {
  it('renders the letter fallback when src is empty', () => {
    render(<ThemedLogo src='' alt='Claude Code' />);
    expect(screen.getByRole('img', { name: 'Claude Code' })).toHaveTextContent('C');
  });

  it('renders the fallback when the image fails to load (no broken-image placeholder)', () => {
    // Non-SVG URL: detection settles synchronously to "not tintable" → plain <img>.
    render(<ThemedLogo src='http://127.0.0.1:9/logo.png' alt='Codex CLI' />);
    const img = document.querySelector('img');
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute('src', 'http://127.0.0.1:9/logo.png');
    fireEvent.error(img!);
    // After the error, the <img> must be gone and replaced by the letter fallback.
    expect(document.querySelector('img')).toBeNull();
    const fallback = screen.getByText('C');
    expect(fallback.closest('[role="img"]')).toHaveAttribute('aria-label', 'Codex CLI');
  });

  it('renders a custom fallback node when provided and the image fails', () => {
    render(
      <ThemedLogo src='http://127.0.0.1:9/broken.png' alt='' fallback={<span data-testid='custom-fallback'>FB</span>} />
    );
    const img = document.querySelector('img');
    expect(img).not.toBeNull();
    fireEvent.error(img!);
    expect(screen.getByTestId('custom-fallback')).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
  });
});
