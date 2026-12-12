export type ChatErrorKind = 'access' | 'rateLimit' | 'timeout' | 'unavailable' | 'unknown';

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
