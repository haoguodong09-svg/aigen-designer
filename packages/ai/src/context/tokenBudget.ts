import type { CanonicalMessage } from '@aigen-designer/types';

/**
 * 轻量 Token 估算（CJK 字符按 ~1.35 token，ASCII/JSON 按 ~0.27 token）
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.codePointAt(i) ?? 0;
    // CJK Unified Ideographs: U+4E00..U+9FFF
    if (code >= 19_968 && code <= 40_959) {
      cjk += 1;
    } else {
      other += 1;
    }
  }
  return Math.ceil(cjk * 1.35 + other * 0.27);
}

export function estimateMessageTokens(msg: CanonicalMessage): number {
  let total = 4 + estimateTextTokens(msg.content);
  if (msg.reasoningContent) {
    total += estimateTextTokens(msg.reasoningContent);
  }
  if (msg.toolCalls) {
    for (const tc of msg.toolCalls) {
      total +=
        6 + estimateTextTokens(tc.name) + estimateTextTokens(tc.arguments);
    }
  }
  return total;
}

export function estimateConversationTokens(
  messages: CanonicalMessage[],
): number {
  return messages.reduce((sum, msg) => sum + estimateMessageTokens(msg), 0);
}

export interface TokenBudgetConfig {
  compactionThresholdRatio: number;
  contextWindow: number;
  reserveOutputTokens: number;
}

export function resolveTokenBudget(
  contextWindow = 64_000,
  maxOutputTokens?: number,
): TokenBudgetConfig {
  const safeWindow = Math.max(8192, contextWindow);
  const defaultReserve = Math.min(8192, Math.floor(safeWindow * 0.15));
  const reserveOutputTokens =
    maxOutputTokens && maxOutputTokens > 0
      ? Math.min(maxOutputTokens, Math.floor(safeWindow * 0.25))
      : defaultReserve;
  return {
    compactionThresholdRatio: 0.75,
    contextWindow: safeWindow,
    reserveOutputTokens,
  };
}

export function shouldCompactContext(
  messages: CanonicalMessage[],
  budget: TokenBudgetConfig,
): boolean {
  const usable = budget.contextWindow - budget.reserveOutputTokens;
  const used = estimateConversationTokens(messages);
  return used >= usable * budget.compactionThresholdRatio;
}
