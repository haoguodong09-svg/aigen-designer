import type { CanonicalMessage } from '@aigen-designer/types';

import { estimateConversationTokens } from './tokenBudget';

export interface CompactionResult {
  compacted: boolean;
  droppedCount: number;
  messages: CanonicalMessage[];
  savedTokens: number;
}

/**
 * 将消息数组切分为不可拆分的逻辑单元（避免切断 assistant.toolCalls 与紧随 role='tool' 配对）
 */
function groupAtomicUnits(messages: CanonicalMessage[]): CanonicalMessage[][] {
  const units: CanonicalMessage[][] = [];
  let i = 0;
  while (i < messages.length) {
    const msg = messages[i];
    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      const group: CanonicalMessage[] = [msg];
      let j = i + 1;
      while (j < messages.length && messages[j]?.role === 'tool') {
        group.push(messages[j]);
        j += 1;
      }
      units.push(group);
      i = j;
      continue;
    }
    units.push([msg]);
    i += 1;
  }
  return units;
}

function summarizeMessages(
  older: CanonicalMessage[],
  maxSummaryChars: number,
  activeSkillIds?: string[],
): string {
  const lines: string[] = ['[历史上下文自动压缩摘要]'];
  if (activeSkillIds && activeSkillIds.length > 0) {
    lines.push(`已激活技能：${activeSkillIds.join(', ')}`);
  }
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
  return summaryText;
}

/**
 * 按轮次/原子工具组边界安全切分并压缩历史上下文：
 * - 多轮对话优先保留最近 `keepRecentTurns` 个完整用户轮次；
 * - 单回合/少回合超长工具链（如 16+ 轮 / 33+ 次工具调用）时，按完整工具组边界压缩早期调用输出，
 *   保留首条用户需求与最近 `keepRecentToolGroups` 组完整交互，绝不破坏 tool_call_id 配对。
 */
export function compactConversationMessages(
  messages: CanonicalMessage[],
  options: {
    activeSkillIds?: string[];
    keepRecentToolGroups?: number;
    keepRecentTurns?: number;
    maxSummaryChars?: number;
  } = {},
): CompactionResult {
  const keepRecentTurns = options.keepRecentTurns ?? 3;
  const keepRecentToolGroups = options.keepRecentToolGroups ?? 6;
  const maxSummaryChars = options.maxSummaryChars ?? 1600;
  const activeSkillIds = options.activeSkillIds;
  const body = messages.filter((m) => m.role !== 'system');

  const userTurnIndices: number[] = [];
  body.forEach((msg, idx) => {
    if (msg.role === 'user') userTurnIndices.push(idx);
  });

  if (userTurnIndices.length > keepRecentTurns) {
    const splitIndex =
      userTurnIndices[userTurnIndices.length - keepRecentTurns];
    const older = body.slice(0, splitIndex);
    const recent = body.slice(splitIndex);

    if (older.length > 0) {
      const summaryMessage: CanonicalMessage = {
        content: summarizeMessages(older, maxSummaryChars, activeSkillIds),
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
  }

  // 单回合/少回合超长工具链兜底压缩：保留首条用户消息 + 压缩中间早期工具组 + 保留最近工具组
  const units = groupAtomicUnits(body);
  const firstUserUnitIdx = units.findIndex((u) => u[0]?.role === 'user');
  const preserveHead = firstUserUnitIdx === 0 ? 1 : 0;
  if (units.length <= preserveHead + keepRecentToolGroups + 1) {
    return {
      compacted: false,
      droppedCount: 0,
      messages,
      savedTokens: 0,
    };
  }

  const headUnits = units.slice(0, preserveHead);
  const tailStart = units.length - keepRecentToolGroups;
  const middleMessages = units.slice(preserveHead, tailStart).flat();
  const tailMessages = units.slice(tailStart).flat();
  if (middleMessages.length === 0) {
    return {
      compacted: false,
      droppedCount: 0,
      messages,
      savedTokens: 0,
    };
  }

  const summaryText = summarizeMessages(
    middleMessages,
    maxSummaryChars,
    activeSkillIds,
  );
  const headMessages = headUnits.flat();
  const beforeTokens = estimateConversationTokens(messages);

  // 若首条保留消息同为 user，直接合并摘要，避免产生连续 user -> user 触发网关 HTTP 400
  let nextMessages: CanonicalMessage[];
  if (
    headMessages.length > 0 &&
    headMessages[headMessages.length - 1].role === 'user'
  ) {
    const mergedHead = headMessages.slice();
    const lastHead = mergedHead[mergedHead.length - 1];
    mergedHead[mergedHead.length - 1] = {
      ...lastHead,
      content: `${lastHead.content}\n\n${summaryText}`,
    };
    nextMessages = [...mergedHead, ...tailMessages];
  } else {
    const summaryMessage: CanonicalMessage = {
      content: summaryText,
      createdAt: Date.now(),
      id: `compacted_tools_${Date.now()}`,
      role: 'user',
    };
    nextMessages = [...headMessages, summaryMessage, ...tailMessages];
  }
  const afterTokens = estimateConversationTokens(nextMessages);

  return {
    compacted: true,
    droppedCount: middleMessages.length,
    messages: nextMessages,
    savedTokens: Math.max(0, beforeTokens - afterTokens),
  };
}
