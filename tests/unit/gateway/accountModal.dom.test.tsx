import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountModal } from '@renderer/pages/settings/GatewaySettings/AccountModal';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
beforeEach(() =>
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn() }))
);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Hub API key entry', () => {
  it('saves keys from multiple accounts together with the selected models', async () => {
    const onSave = vi.fn();
    render(<AccountModal visible initialPlatform='openrouter' onClose={vi.fn()} onSave={onSave} />);
    const field = screen.getByPlaceholderText('settings.apiKeyPlaceholder');
    expect(field.tagName).toBe('TEXTAREA');
    fireEvent.change(field, { target: { value: 'first-account-key\nsecond-account-key' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Account' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          platform: 'openrouter',
          apiKey: 'first-account-key\nsecond-account-key',
          models: expect.arrayContaining(['deepseek/deepseek-r1']),
        })
      )
    );
  });

  it('does not save when the account URL is missing', async () => {
    const onSave = vi.fn();
    render(<AccountModal visible initialPlatform='openrouter' onClose={vi.fn()} onSave={onSave} />);
    fireEvent.change(screen.getByPlaceholderText('API Base URL'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Account' }));
    await waitFor(() => expect(document.querySelector('.arco-form-item-status-error')).not.toBeNull());
    expect(onSave).not.toHaveBeenCalled();
  });
});
