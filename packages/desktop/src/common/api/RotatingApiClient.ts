import { parseApiKeys } from '@/common/utils/protocolDetector';
import { ApiKeyManager } from './ApiKeyManager';
import type { AuthType } from '@/common/types/provider/authType';

// Unified interface for chat completion across different providers
export interface UnifiedChatCompletionParams {
  model: string;
  messages: unknown; // Allow flexible message formats for compatibility
}

export interface UnifiedChatCompletionResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: {
      role: string;
      content: string;
      images?: Array<{
        type: 'image_url';
        image_url: { url: string };
      }>;
    };
    finish_reason: string;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export interface RotatingApiClientOptions {
  maxRetries?: number;
  retryDelay?: number;
}

// Constants for better maintainability
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_RETRY_DELAY = 1000;
const _RETRYABLE_STATUS_CODES = new Set([401, 429, 503]); // Reserved for future use

export interface ApiError extends Error {
  status?: number;
  code?: number;
}

export abstract class RotatingApiClient<T> {
  protected apiKeyManager?: ApiKeyManager;
  protected client?: T;
  protected readonly createClientFn: (api_key: string) => T;
  protected readonly options: Required<RotatingApiClientOptions>;
  protected readonly originalApiKeys: string;

  constructor(
    api_keys: string,
    authType: AuthType,
    createClientFn: (api_key: string) => T,
    options: RotatingApiClientOptions = {}
  ) {
    this.originalApiKeys = api_keys;
    this.createClientFn = createClientFn;
    this.options = {
      maxRetries: options.maxRetries ?? Math.max(DEFAULT_MAX_RETRIES, new Set(parseApiKeys(api_keys)).size),
      retryDelay: options.retryDelay ?? DEFAULT_RETRY_DELAY,
    };

    if (parseApiKeys(api_keys).length > 1) {
      this.apiKeyManager = new ApiKeyManager(api_keys, authType);
    }

    this.initializeClient();
  }

  protected initializeClient(): void {
    const api_key = this.getCurrentApiKey();

    if (api_key) {
      try {
        this.client = this.createClientFn(api_key);
      } catch (error) {
        console.error('[RotatingApiClient] Client initialization failed:', error);
        throw error;
      }
    }
  }

  protected getCurrentApiKey(): string | undefined {
    if (this.apiKeyManager?.hasMultipleKeys()) {
      return this.apiKeyManager.getCurrentKey();
    }
    // For single key case, extract the first key
    return this.extractFirstKey();
  }

  private extractFirstKey(): string | undefined {
    return parseApiKeys(this.originalApiKeys)[0];
  }

  protected isRetryableError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;

    const apiError = error as ApiError;
    const status = apiError.status || apiError.code;

    // Retry on 401 (unauthorized), 402 (quota), 429 (rate limit), 503 (service unavailable), and 5xx errors
    return status === 401 || status === 402 || status === 429 || status === 503 || (status >= 500 && status < 600);
  }

  protected delay(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal?.reason);
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  async executeWithRetry<R>(operation: (client: T) => Promise<R>, signal?: AbortSignal): Promise<R> {
    signal?.throwIfAborted();
    if (!this.client) {
      throw new Error('Client not initialized - no valid API key provided');
    }

    if (this.apiKeyManager?.hasMultipleKeys()) {
      const priorKey = this.apiKeyManager.getCurrentKey();
      if (!this.apiKeyManager.selectAvailableKey()) {
        throw Object.assign(new Error('All API keys are cooling down'), { status: 429 });
      }
      if (this.apiKeyManager.getCurrentKey() !== priorKey) this.initializeClient();
    }

    let lastError: unknown;

    for (let attempt = 0; attempt < this.options.maxRetries; attempt++) {
      try {
        signal?.throwIfAborted();
        return await operation(this.client);
      } catch (error) {
        signal?.throwIfAborted();
        lastError = error;

        const isLastAttempt = attempt === this.options.maxRetries - 1;
        if (!this.isRetryableError(error)) break;

        if (this.apiKeyManager?.hasMultipleKeys()) {
          if (!this.apiKeyManager.rotateKey()) break;
          this.initializeClient();
        }

        if (isLastAttempt) break;

        // Regular retry with delay
        await this.delay(this.options.retryDelay * (attempt + 1), signal);
      }
    }

    throw lastError;
  }

  hasMultipleKeys(): boolean {
    return this.apiKeyManager?.hasMultipleKeys() ?? false;
  }

  getKeyStatus() {
    return this.apiKeyManager?.getStatus() ?? null;
  }
}
