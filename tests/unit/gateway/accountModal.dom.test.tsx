import React from 'react';
import { Message } from '@arco-design/web-react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ipcBridge } from '@/common';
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

  it('fetches available models via main-process gateway IPC instead of renderer fetch', async () => {
    const success = vi.spyOn(Message, 'success').mockImplementation(() => undefined);
    const fetchModels = vi.fn().mockResolvedValue({ success: true, models: ['working-model'] });
    const rendererFetch = vi.fn();
    vi.stubGlobal('fetch', rendererFetch);
    vi.stubGlobal('electronAPI', { gatewayFetchModels: fetchModels });
    render(<AccountModal visible initialPlatform='openrouter' onClose={vi.fn()} onSave={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText('settings.apiKeyPlaceholder'), {
      target: { value: 'first-key second-key' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Fetch Models from Provider' }));
    await waitFor(() => expect(success).toHaveBeenCalledWith('Loaded 1 models successfully!'));
    expect(rendererFetch).not.toHaveBeenCalled();
    expect(fetchModels).toHaveBeenCalledWith({
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: 'first-key second-key',
      platform: 'openrouter',
      isOAuth: false,
    });
  });

  it('shows an error toast when gatewayFetchModels returns failure', async () => {
    const error = vi.spyOn(Message, 'error').mockImplementation(() => undefined);
    const fetchModels = vi.fn().mockResolvedValue({ success: false, error: 'Server returned HTTP 401' });
    vi.stubGlobal('electronAPI', { gatewayFetchModels: fetchModels });
    render(<AccountModal visible initialPlatform='openrouter' onClose={vi.fn()} onSave={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Fetch Models from Provider' }));
    await waitFor(() => expect(error).toHaveBeenCalledWith('Failed to fetch models: Server returned HTTP 401'));
  });

  it('falls back to ipcBridge.mode.fetchModelList with multi-key retry when gatewayFetchModels is unavailable', async () => {
    const success = vi.spyOn(Message, 'success').mockImplementation(() => undefined);
    const warning = vi.spyOn(Message, 'warning').mockImplementation(() => undefined);
    const backendFetch = vi
      .spyOn(ipcBridge.mode.fetchModelList, 'invoke')
      .mockRejectedValueOnce(new Error('HTTP 429'))
      .mockResolvedValueOnce({ models: ['openai/gpt-4o', { id: 'claude-3-5-sonnet', name: 'Claude 3.5 Sonnet' }] });
    vi.stubGlobal('electronAPI', {});
    render(<AccountModal visible initialPlatform='openrouter' onClose={vi.fn()} onSave={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText('settings.apiKeyPlaceholder'), {
      target: { value: 'bad-key good-key' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Fetch Models from Provider' }));
    await waitFor(() => expect(success).toHaveBeenCalledWith('Loaded 2 models successfully!'));
    expect(warning).not.toHaveBeenCalled();
    expect(backendFetch).toHaveBeenCalledTimes(2);
    expect(backendFetch).toHaveBeenNthCalledWith(1, {
      platform: 'openrouter',
      base_url: 'https://openrouter.ai/api/v1',
      api_key: 'bad-key',
      try_fix: true,
    });
    expect(backendFetch).toHaveBeenNthCalledWith(2, {
      platform: 'openrouter',
      base_url: 'https://openrouter.ai/api/v1',
      api_key: 'good-key',
      try_fix: true,
    });
  });

  it('does not save when the account URL is missing', async () => {
    const onSave = vi.fn();
    render(<AccountModal visible initialPlatform='openrouter' onClose={vi.fn()} onSave={onSave} />);
    fireEvent.change(screen.getByPlaceholderText('API Base URL'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Account' }));
    await waitFor(() => expect(document.querySelector('.arco-form-item-status-error')).not.toBeNull());
    expect(onSave).not.toHaveBeenCalled();
  });

  it('allows freely typing large TPM and RPM token limits without clamping mid-keystroke', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<AccountModal visible initialPlatform='openrouter' onClose={vi.fn()} onSave={onSave} />);

    const rpmInput = screen.getByPlaceholderText('e.g. 15');
    const tpmInput = screen.getByPlaceholderText('e.g. 1000000');

    await user.type(rpmInput, '60');
    expect(rpmInput).toHaveValue('60');
    fireEvent.blur(rpmInput);

    await user.type(tpmInput, '500000');
    expect(tpmInput).toHaveValue('500000');
    fireEvent.blur(tpmInput);

    await user.click(screen.getByRole('button', { name: 'Save Account' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          quotaLimit: {
            requestsPerMinute: 60,
            tokensPerMinute: 500000,
          },
        })
      )
    );
  });

  it('reloads existing RPM/TPM limits, clamps below-min TPM, allows clearing RPM, and commits on direct save click', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const existingAccount = {
      id: 'acc-1',
      name: 'OpenRouter Main',
      platform: 'openrouter' as const,
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: 'sk-test',
      authType: 'apiKey' as const,
      models: ['deepseek/deepseek-r1'],
      enabled: true,
      quotaLimit: {
        requestsPerMinute: 30,
        tokensPerMinute: 250000,
      },
    };

    render(<AccountModal visible account={existingAccount} onClose={vi.fn()} onSave={onSave} />);

    const rpmInput = screen.getByPlaceholderText('e.g. 15');
    const tpmInput = screen.getByPlaceholderText('e.g. 1000000');
    expect(rpmInput).toHaveValue('30');
    expect(tpmInput).toHaveValue('250000');

    // Clearing RPM removes the optional limit.
    await user.clear(rpmInput);
    // Typing below TPM min (1000) and clicking Save directly (blur via button click) clamps to 1000 and saves.
    await user.clear(tpmInput);
    await user.type(tpmInput, '500');

    await user.click(screen.getByRole('button', { name: 'Save Account' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          quotaLimit: {
            requestsPerMinute: undefined,
            tokensPerMinute: 1000,
          },
        })
      )
    );
  });
});
