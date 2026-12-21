import type { CanonicalMessage } from '@aigen-designer/types';

import { estimateConversationTokens } from './tokenBudget';

export interface CompactionResult {
  compacted: boolean;
  droppedCount: number;
  messages: CanonicalMessage[];
  savedTokens: number;
}

/**
 * 按轮次边界安全切分并压缩历史上下文：
 * - 始终保留最近 `keepRecentTurns` 个完整用户轮次（不会切断 assistant.toolCalls 与 role='tool' 配对）
 * - 更早的历史压缩为一条结构化摘要 user/assistant 备忘消息
 */
export function compactConversationMessages(
  messages: CanonicalMessage[],
  options: {
    keepRecentTurns?: number;
    maxSummaryChars?: number;
  } = {},
): CompactionResult {
  const keepRecentTurns = options.keepRecentTurns ?? 3;
  const maxSummaryChars = options.maxSummaryChars ?? 1600;
  const body = messages.filter((m) => m.role !== 'system');

  const userTurnIndices: number[] = [];
  body.forEach((msg, idx) => {
    if (msg.role === 'user') userTurnIndices.push(idx);
  });

  if (userTurnIndices.length <= keepRecentTurns) {
    return {
      compacted: false,
      droppedCount: 0,
      messages,
      savedTokens: 0,
    };
  }

  const splitIndex = userTurnIndices[userTurnIndices.length - keepRecentTurns];
  const older = body.slice(0, splitIndex);
  const recent = body.slice(splitIndex);

  if (older.length === 0) {
    return {
      compacted: false,
      droppedCount: 0,
      messages,
      savedTokens: 0,
    };
  }

  const lines: string[] = ['[历史上下文自动压缩摘要]'];
  for (const msg of older) {
    if (msg.role === 'user') {
      lines.push(
        `- 用户: ${msg.content.replaceAll(/\s+/g, ' ').slice(0, 120)}`,
      );
    } else if (msg.role === 'assistant' && msg.content) {
      lines.push(
        `- 助手: ${msg.content.replaceAll(/\s+/g, ' ').slice(0, 120)}`,
      );
    } else if (msg.role === 'tool') {
      const status = msg.toolError ? '失败' : '成功';
      lines.push(`- 工具 ${msg.toolName ?? ''}(${status})`);
    }
  }
  let summaryText = lines.join('\n');
  if (summaryText.length > maxSummaryChars) {
    summaryText = `${summaryText.slice(0, maxSummaryChars - 20)}\n...(早期记录略)...`;
  }

  const summaryMessage: CanonicalMessage = {
    content: summaryText,
    createdAt: Date.now(),
    id: `compacted_${Date.now()}`,
    role: 'user',
  };

  const beforeTokens = estimateConversationTokens(messages);
  const nextMessages = [summaryMessage, ...recent];
  const afterTokens = estimateConversationTokens(nextMessages);

  return {
    compacted: true,
    droppedCount: older.length,
    messages: nextMessages,
    savedTokens: Math.max(0, beforeTokens - afterTokens),
  };
}
