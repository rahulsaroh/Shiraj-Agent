export type ChatErrorKind = 'access' | 'rateLimit' | 'timeout' | 'unavailable' | 'unknown';

export type OrganizationErrorNotification = {
  payload: string;
  count: number;
  occurredAt: number;
  onRetry?: () => void;
};

/** Collapse identical failures inside one recovery surface for a bounded time window. */
export function dedupeOrganizationError(
  current: OrganizationErrorNotification | null,
  payload: string,
  onRetry?: () => void,
  now = Date.now(),
  windowMs = 10_000
): OrganizationErrorNotification {
  if (current?.payload === payload && now - current.occurredAt <= windowMs) {
    return { ...current, count: current.count + 1, occurredAt: now, onRetry: onRetry ?? current.onRetry };
  }
  return { payload, count: 1, occurredAt: now, onRetry };
}

export const ORGANIZATION_ERROR_EVENT = 'aionui:organization-error';

/** Publish an operation failure to the active organization page's persistent error card. */
export function reportOrganizationError(payload: string, onRetry?: () => void): void {
  window.dispatchEvent(
    new CustomEvent<OrganizationErrorNotification>(ORGANIZATION_ERROR_EVENT, {
      detail: { payload, count: 1, occurredAt: Date.now(), onRetry },
    })
  );
}

/** Recognize persisted inference failures without interpreting normal assistant prose. */
export function isChatFailure(content: string, isSystem: boolean, isHalted: boolean): boolean {
  return /^\s*\[Inference Error\s*:/i.test(content) || (isSystem && (isHalted || /^\s*Error\s*:/i.test(content)));
}

/** Classify provider errors while keeping their original payload available for Copy. */
export function classifyChatError(payload: string): ChatErrorKind {
  if (/\b(?:401|403)\b|verify your account|(?:no valid|invalid) licen[cs]e|unauthori[sz]ed|forbidden/i.test(payload)) {
    return 'access';
  }
  if (/\b429\b|rate[ -]?limit|too many requests/i.test(payload)) return 'rateLimit';
  if (/\b(?:408|504)\b|time[ -]?out|timed out/i.test(payload)) return 'timeout';
  if (/\b5\d\d\b|service unavailable|bad gateway/i.test(payload)) return 'unavailable';
  return 'unknown';
}
