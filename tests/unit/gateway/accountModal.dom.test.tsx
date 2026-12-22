import React from 'react';
import { Message } from '@arco-design/web-react';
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
  vi.restoreAllMocks();
});

describe('Hub API key entry', () => {
  it('saves keys from multiple accounts together with the selected models', async () => {
    const onSave = vi.fn();
    render(<AccountModal visible initialPlatform='openrouter' onClose={vi.fn()} onSave={onSave} />);
    const field = screen.getByPlaceholderText('settings.apiKeyPlaceholder');
    expect(field.tagName).toBe('TEXTAREA');
    fireEvent.change(field, {
      target: { value: 'first-account-key second-account-key,third-account-key\nfirst-account-key' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Account' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          platform: 'openrouter',
          apiKey: 'first-account-key\nsecond-account-key\nthird-account-key',
          models: expect.arrayContaining(['deepseek/deepseek-r1']),
        })
      )
    );
  });

  it('fetches available models using the next key after a rate limit', async () => {
    const success = vi.spyOn(Message, 'success').mockImplementation(() => undefined);
    const fetchModels = vi
      .fn()
      .mockResolvedValueOnce(new Response('{}', { status: 429 }))
      .mockResolvedValueOnce(Response.json({ data: [{ id: 'working-model' }] }));
    vi.stubGlobal('fetch', fetchModels);
    render(<AccountModal visible initialPlatform='openrouter' onClose={vi.fn()} onSave={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText('settings.apiKeyPlaceholder'), {
      target: { value: 'first-key second-key' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Fetch Models from Provider' }));
    await waitFor(() => expect(success).toHaveBeenCalled());
    expect(fetchModels).toHaveBeenCalledTimes(2);
    expect(fetchModels.mock.calls.map(([, options]) => options.headers.Authorization)).toEqual([
      'Bearer first-key',
      'Bearer second-key',
    ]);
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
