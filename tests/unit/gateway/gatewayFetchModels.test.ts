import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchGatewayModels } from '@process/bridge/gatewayBridge';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('fetchGatewayModels', () => {
  it('retries with the next key after 401, 402, or 429 and sorts models', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('{}', { status: 429 }))
      .mockResolvedValueOnce(new Response('{}', { status: 402 }))
      .mockResolvedValueOnce(new Response('{}', { status: 401 }))
      .mockResolvedValueOnce(
        Response.json({
          data: [{ id: 'openai/gpt-4o' }, { id: 'claude-3-5-sonnet' }, { id: 'antigravity/gemini' }],
        })
      );
    vi.stubGlobal('fetch', mockFetch);

    const res = await fetchGatewayModels({
      baseUrl: 'https://openrouter.ai/api/v1/',
      apiKey: 'key-1 key-2,key-3\nkey-4 key-1',
      platform: 'openrouter',
    });

    expect(res).toEqual({
      success: true,
      models: ['antigravity/gemini', 'claude-3-5-sonnet', 'openai/gpt-4o'],
    });
    expect(mockFetch).toHaveBeenCalledTimes(4);
    expect(mockFetch.mock.calls.map(([url]) => url)).toEqual(Array(4).fill('https://openrouter.ai/api/v1/models'));
    expect(mockFetch.mock.calls.map(([, options]) => options.headers.Authorization)).toEqual([
      'Bearer key-1',
      'Bearer key-2',
      'Bearer key-3',
      'Bearer key-4',
    ]);
  });

  it('uses Anthropic x-api-key and anthropic-version headers for non-OAuth accounts', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce(Response.json({ data: [{ id: 'claude-sonnet-4' }] }));
    vi.stubGlobal('fetch', mockFetch);

    const res = await fetchGatewayModels({
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: 'sk-ant-123',
      platform: 'anthropic',
      isOAuth: false,
    });

    expect(res).toEqual({ success: true, models: ['claude-sonnet-4'] });
    expect(mockFetch).toHaveBeenCalledWith('https://api.anthropic.com/v1/models', {
      headers: {
        'x-api-key': 'sk-ant-123',
        'anthropic-version': '2023-06-01',
      },
    });
  });

  it('uses Bearer auth for Anthropic OAuth accounts', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce(Response.json({ data: [{ id: 'claude-sonnet-4' }] }));
    vi.stubGlobal('fetch', mockFetch);

    await fetchGatewayModels({
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: 'sk-ant-oat-123',
      platform: 'anthropic',
      isOAuth: true,
    });

    expect(mockFetch).toHaveBeenCalledWith('https://api.anthropic.com/v1/models', {
      headers: { Authorization: 'Bearer sk-ant-oat-123' },
    });
  });

  it('normalizes Gemini base URL to /openai/models', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce(Response.json({ data: [{ name: 'gemini-2.5-pro' }] }));
    vi.stubGlobal('fetch', mockFetch);

    const res = await fetchGatewayModels({
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: 'AIzaTest',
      platform: 'gemini',
    });

    expect(res).toEqual({ success: true, models: ['gemini-2.5-pro'] });
    expect(mockFetch).toHaveBeenCalledWith('https://generativelanguage.googleapis.com/v1beta/openai/models', {
      headers: { Authorization: 'Bearer AIzaTest' },
    });
  });

  it('returns an error when baseUrl is empty', async () => {
    const res = await fetchGatewayModels({ baseUrl: '   ' });
    expect(res).toEqual({ success: false, error: 'Please enter a Base URL first' });
  });
});
