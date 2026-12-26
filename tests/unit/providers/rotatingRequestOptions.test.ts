import { expect, it, vi } from 'vitest';
import { OpenAIRotatingClient } from '@/common/api/OpenAIRotatingClient';
import { AnthropicRotatingClient } from '@/common/api/AnthropicRotatingClient';
import { GeminiRotatingClient } from '@/common/api/GeminiRotatingClient';

const { create, init } = vi.hoisted(() => ({ create: vi.fn(), init: vi.fn() }));
vi.mock('openai', () => ({
  default: class {
    constructor(config: unknown) {
      init(config);
    }
    chat = { completions: { create } };
  },
}));
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = { create };
  },
}));
vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    models = { generateContent: create };
  },
}));

const params = { model: 'test', messages: [{ role: 'user' as const, content: 'draw a cat' }], temperature: 0.4 };

it('forwards request controls and preserves generation settings', async () => {
  const options = { signal: new AbortController().signal, timeout: 4200 };
  const error = new Error('stop');
  create.mockRejectedValue(error);
  const openai = new OpenAIRotatingClient('key', { timeout: 9000 });
  expect(init).toHaveBeenCalledWith(expect.objectContaining({ timeout: 9000 }));
  await expect(openai.createChatCompletion(params, options)).rejects.toBe(error);
  expect(create).toHaveBeenLastCalledWith(params, options);
  await expect(new AnthropicRotatingClient('key').createChatCompletion(params, options)).rejects.toBe(error);
  expect(create).toHaveBeenLastCalledWith(expect.anything(), options);
  await expect(new GeminiRotatingClient('key').createChatCompletion(params, options)).rejects.toBe(error);
  expect(create).toHaveBeenLastCalledWith(
    expect.objectContaining({
      config: expect.objectContaining({
        responseModalities: ['IMAGE', 'TEXT'],
        abortSignal: options.signal,
        httpOptions: { timeout: 4200 },
      }),
    })
  );
});

it('cancels pending retry timers and skips already aborted requests', async () => {
  vi.useFakeTimers();
  try {
    create.mockReset().mockRejectedValue({ status: 429 });
    const controller = new AbortController();
    const client = new OpenAIRotatingClient('key', {}, { retryDelay: 10000, maxRetries: 3 });
    const run = () => client.createChatCompletion(params, { signal: controller.signal });
    const pending = run();
    await vi.advanceTimersByTimeAsync(1);
    expect(vi.getTimerCount()).toBe(1);
    controller.abort();
    await expect(pending).rejects.toBe(controller.signal.reason);
    expect(vi.getTimerCount()).toBe(0);
    await expect(run()).rejects.toBe(controller.signal.reason);
    expect(create).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
