import type {
  AiCompactionState,
  CanonicalMessage,
} from '@aigen-designer/types';

import { sliceByCodePoints, truncateToolOutput } from './outputTruncator';
import { estimateConversationTokens, estimateTextTokens } from './tokenBudget';

export const COMPACTION_SUMMARY_HEADER = '[历史上下文自动压缩摘要]';
const SUMMARY_TRUNCATION_SUFFIX = '\n...(早期记录略)...';
const DEFAULT_MAX_SUMMARY_CHARS = 1600;
const DEFAULT_LLM_TIMEOUT_MS = 20_000;

export interface CompactionResult {
  compacted: boolean;
  compactionId?: string;
  compactionState?: AiCompactionState;
  droppedCount: number;
  messages: CanonicalMessage[];
  mode?: 'deterministic' | 'llm';
  savedTokens: number;
  summaryText?: string;
}

export interface CompactConversationOptions {
  activeSkillIds?: string[];
  compactionId?: string;
  forceOverflow?: boolean;
  keepRecentToolGroups?: number;
  keepRecentTurns?: number;
  maxSummaryChars?: number;
  /** 当保留尾部超过 `targetMaxTokens` 时是否自动剪枝旧工具输出（默认在提供 `targetMaxTokens` 时启用） */
  pruneTailWhenOverTarget?: boolean;
  /** 目标尾部/结果 Token 上限：超出时自动对保留尾部执行工具输出剪枝或收紧为工具链原子压缩 */
  targetMaxTokens?: number;
}

export interface PruneToolResultsOptions {
  /** 豁免剪枝的工具名集合（如 load_skill，避免剪枝截断按需加载的技能规范正文） */
  exemptToolNames?: ReadonlySet<string>;
  keepRecentToolGroups?: number;
  maxCharsPerResult?: number;
  minCharsToPrune?: number;
}

export interface PruneToolResultsResult {
  messages: CanonicalMessage[];
  prunedCount: number;
  savedTokens: number;
}

export interface LlmCompactionParams extends CompactConversationOptions {
  messages: CanonicalMessage[];
  signal?: AbortSignal;
  summarize?: (prompt: string, signal?: AbortSignal) => Promise<string>;
  timeoutMs?: number;
}

export interface LlmCompactionResult extends CompactionResult {
  mode: 'deterministic' | 'llm';
}

/**
 * 判断一条消息是否为自动压缩摘要消息（兼容 meta 标记与历史前缀）
 */
export function isCompactionSummaryMessage(msg: CanonicalMessage): boolean {
  if (!msg) return false;
  if (msg.meta?.kind === 'compaction_summary') return true;
  return (
    msg.role === 'user' &&
    msg.content.trimStart().startsWith(COMPACTION_SUMMARY_HEADER)
  );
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

function capSummaryText(text: string, maxSummaryChars: number): string {
  const safeMax = Math.max(40, Math.floor(maxSummaryChars));
  const cps = Array.from(text);
  if (cps.length <= safeMax) return text;
  const suffixCps = Array.from(SUMMARY_TRUNCATION_SUFFIX);
  const keep = Math.max(10, safeMax - suffixCps.length);
  return `${cps.slice(0, keep).join('')}${SUMMARY_TRUNCATION_SUFFIX}`;
}

function extractSummaryBodyLines(raw: string): string[] {
  const lines = raw.split('\n');
  const out: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed === COMPACTION_SUMMARY_HEADER) continue;
    if (trimmed.startsWith('已激活技能：')) continue;
    if (trimmed === '...(早期记录略)...') continue;
    out.push(line);
  }
  return out;
}

/**
 * 将内嵌了旧压缩摘要的 user 消息拆分为原始用户提示与历史摘要两段
 */
function splitEmbeddedSummary(content: string): {
  embeddedSummary: null | string;
  originalContent: string;
} {
  const marker = `\n\n${COMPACTION_SUMMARY_HEADER}`;
  const idx = content.indexOf(marker);
  if (idx === -1) {
    return { embeddedSummary: null, originalContent: content };
  }
  return {
    embeddedSummary: content.slice(idx + 2),
    originalContent: content.slice(0, idx),
  };
}

function summarizeMessages(
  older: CanonicalMessage[],
  maxSummaryChars: number,
  activeSkillIds?: string[],
  extraPriorSummary?: null | string,
): string {
  const lines: string[] = [COMPACTION_SUMMARY_HEADER];
  if (activeSkillIds && activeSkillIds.length > 0) {
    lines.push(`已激活技能：${activeSkillIds.join(', ')}`);
  }

  const seenLines = new Set<string>();
  const pushUnique = (line: string) => {
    const key = line.trim();
    if (!key || seenLines.has(key)) return;
    seenLines.add(key);
    lines.push(line);
  };

  if (extraPriorSummary) {
    for (const line of extractSummaryBodyLines(extraPriorSummary)) {
      pushUnique(line);
    }
  }

  for (const msg of older) {
    if (isCompactionSummaryMessage(msg)) {
      // 保留并合并既有压缩摘要，绝不当成普通 user 消息截断至 120 字
      for (const line of extractSummaryBodyLines(msg.content)) {
        pushUnique(line);
      }
      continue;
    }
    if (msg.role === 'user') {
      const { embeddedSummary, originalContent } = splitEmbeddedSummary(
        msg.content,
      );
      if (embeddedSummary) {
        for (const line of extractSummaryBodyLines(embeddedSummary)) {
          pushUnique(line);
        }
      }
      const clean = sliceByCodePoints(
        originalContent.replaceAll(/\s+/g, ' ').trim(),
        0,
        120,
      );
      if (clean) {
        pushUnique(`- 用户: ${clean}`);
      }
    } else if (msg.role === 'assistant' && msg.content) {
      const clean = sliceByCodePoints(
        msg.content.replaceAll(/\s+/g, ' ').trim(),
        0,
        120,
      );
      if (clean) {
        pushUnique(`- 助手: ${clean}`);
      }
    } else if (msg.role === 'tool') {
      const status = msg.toolError ? '失败' : '成功';
      pushUnique(`- 工具 ${msg.toolName ?? ''}(${status})`);
    }
  }

  return capSummaryText(lines.join('\n'), maxSummaryChars);
}

/**
 * 零成本剪枝：在保护最近 `keepRecentToolGroups` 个原子单元的前提下，
 * 对更早的超大 `role='tool'` 输出做 Unicode 安全的头尾截断。
 */
export function pruneOldToolResults(
  messages: CanonicalMessage[],
  options: PruneToolResultsOptions = {},
): PruneToolResultsResult {
  const keepRecentToolGroups = Math.max(0, options.keepRecentToolGroups ?? 4);
  const maxCharsPerResult = Math.max(120, options.maxCharsPerResult ?? 400);
  const minCharsToPrune = Math.max(
    maxCharsPerResult,
    options.minCharsToPrune ?? maxCharsPerResult,
  );

  const exemptToolNames = options.exemptToolNames;
  const units = groupAtomicUnits(messages);
  const protectedStartUnit = Math.max(0, units.length - keepRecentToolGroups);

  let prunedCount = 0;
  let savedTokens = 0;
  const nextUnits = units.map((unit, unitIdx) => {
    if (unitIdx >= protectedStartUnit) return unit;
    return unit.map((msg) => {
      if (msg.role !== 'tool') return msg;
      if (msg.toolName && exemptToolNames?.has(msg.toolName)) return msg;
      if (Array.from(msg.content).length <= minCharsToPrune) return msg;
      const truncated = truncateToolOutput(msg.content, maxCharsPerResult);
      if (!truncated.truncated) return msg;
      const before = estimateTextTokens(msg.content);
      const after = estimateTextTokens(truncated.text);
      prunedCount += 1;
      savedTokens += Math.max(0, before - after);
      return {
        ...msg,
        content: truncated.text,
      };
    });
  });

  if (prunedCount === 0) {
    return { messages, prunedCount: 0, savedTokens: 0 };
  }
  return {
    messages: nextUnits.flat(),
    prunedCount,
    savedTokens,
  };
}

interface PlannedCompactionSplit {
  compactionId: string;
  coveredMessageCount: number;
  coveredThroughMessageId?: string;
  droppedCount: number;
  headMessages: CanonicalMessage[];
  kind: 'multi_turn' | 'tool_chain';
  priorSummary: null | string;
  shadowedMessages: CanonicalMessage[];
  sourceMessageCount: number;
  tailMessages: CanonicalMessage[];
}

function resolveStableCompactionId(
  messages: CanonicalMessage[],
  explicitId?: string,
): string {
  if (explicitId) return explicitId;
  for (const msg of messages) {
    if (msg.meta?.compactionId) return msg.meta.compactionId;
  }
  return 'compaction_active';
}

function pruneTailToTarget(
  tailMessages: CanonicalMessage[],
  targetMaxTokens: number | undefined,
  options: CompactConversationOptions,
): CanonicalMessage[] {
  if (
    targetMaxTokens === undefined ||
    !Number.isFinite(targetMaxTokens) ||
    targetMaxTokens <= 0 ||
    options.pruneTailWhenOverTarget === false
  ) {
    return tailMessages;
  }
  if (estimateConversationTokens(tailMessages) <= targetMaxTokens) {
    return tailMessages;
  }
  const firstPassKeep = options.forceOverflow ? 1 : 2;
  const firstPass = pruneOldToolResults(tailMessages, {
    keepRecentToolGroups: firstPassKeep,
    maxCharsPerResult: options.forceOverflow ? 240 : 400,
    minCharsToPrune: options.forceOverflow ? 240 : 400,
  });
  let current = firstPass.messages;
  if (estimateConversationTokens(current) <= targetMaxTokens) {
    return current;
  }
  const secondPass = pruneOldToolResults(current, {
    keepRecentToolGroups: 1,
    maxCharsPerResult: 300,
    minCharsToPrune: 300,
  });
  current = secondPass.messages;
  if (estimateConversationTokens(current) <= targetMaxTokens) {
    return current;
  }
  // 极端兜底：仅剩 1 组工具输出仍远超目标上限时，对最后一组 tool 输出也做头尾截断
  const finalPass = pruneOldToolResults(current, {
    keepRecentToolGroups: 0,
    maxCharsPerResult: 240,
    minCharsToPrune: 240,
  });
  return finalPass.messages;
}

function planToolChainSplit(
  body: CanonicalMessage[],
  compactionId: string,
  keepRecentToolGroups: number,
): null | PlannedCompactionSplit {
  const units = groupAtomicUnits(body);
  // 已有前导摘要时只保留摘要作为头部，否则保留首条真实用户消息
  let preserveHead = 0;
  while (
    preserveHead < units.length &&
    units[preserveHead].length === 1 &&
    isCompactionSummaryMessage(units[preserveHead][0])
  ) {
    preserveHead += 1;
  }
  if (
    preserveHead === 0 &&
    units.length > 0 &&
    units[0].length === 1 &&
    units[0][0].role === 'user'
  ) {
    preserveHead = 1;
  }

  if (units.length <= preserveHead + keepRecentToolGroups) {
    return null;
  }

  const headUnits = units.slice(0, preserveHead);
  const tailStart = units.length - keepRecentToolGroups;
  const middleMessages = units.slice(preserveHead, tailStart).flat();
  const tailMessages = units.slice(tailStart).flat();
  if (middleMessages.length === 0) {
    return null;
  }

  const headMessages = headUnits.flat();
  let priorSummary: null | string = null;
  if (headMessages.length > 0) {
    const lastHead = headMessages[headMessages.length - 1];
    if (isCompactionSummaryMessage(lastHead)) {
      priorSummary = lastHead.content;
    } else if (lastHead.role === 'user') {
      priorSummary = splitEmbeddedSummary(lastHead.content).embeddedSummary;
    }
  }

  return {
    compactionId,
    coveredMessageCount: headMessages.length + middleMessages.length,
    coveredThroughMessageId: middleMessages[middleMessages.length - 1]?.id,
    droppedCount: middleMessages.length,
    headMessages,
    kind: 'tool_chain',
    priorSummary,
    shadowedMessages: middleMessages,
    sourceMessageCount: body.length,
    tailMessages,
  };
}

function planCompactionSplit(
  messages: CanonicalMessage[],
  options: CompactConversationOptions,
): null | PlannedCompactionSplit {
  const forceOverflow = options.forceOverflow === true;
  const keepRecentTurns = forceOverflow
    ? Math.min(options.keepRecentTurns ?? 3, 1)
    : (options.keepRecentTurns ?? 3);
  const keepRecentToolGroups = forceOverflow
    ? Math.min(options.keepRecentToolGroups ?? 6, 1)
    : (options.keepRecentToolGroups ?? 6);
  const targetMaxTokens = options.targetMaxTokens;
  const shouldTrimTail =
    targetMaxTokens !== undefined &&
    Number.isFinite(targetMaxTokens) &&
    targetMaxTokens > 0 &&
    options.pruneTailWhenOverTarget !== false;
  const body = messages.filter((m) => m.role !== 'system');
  const compactionId = resolveStableCompactionId(body, options.compactionId);

  // 1. 多轮分支：排除既有压缩摘要节点，避免二次压缩时误把摘要算成用户轮次
  const realUserTurnIndices: number[] = [];
  body.forEach((msg, idx) => {
    if (msg.role === 'user' && !isCompactionSummaryMessage(msg)) {
      realUserTurnIndices.push(idx);
    }
  });

  if (realUserTurnIndices.length > keepRecentTurns) {
    const splitIndex =
      realUserTurnIndices[realUserTurnIndices.length - keepRecentTurns];
    const older = body.slice(0, splitIndex);
    const recent = body.slice(splitIndex);
    if (older.length > 0) {
      let tailMessages = recent;
      if (shouldTrimTail && targetMaxTokens !== undefined) {
        tailMessages = pruneTailToTarget(recent, targetMaxTokens, options);
        if (estimateConversationTokens(tailMessages) > targetMaxTokens) {
          // 剪枝后尾部仍超预算时，收紧为原子工具链压缩并继续对尾部剪枝
          const tightenedKeep = forceOverflow
            ? 1
            : Math.min(keepRecentToolGroups, 2);
          const chainSplit = planToolChainSplit(
            body,
            compactionId,
            tightenedKeep,
          );
          if (chainSplit) {
            const prunedChainTail = pruneTailToTarget(
              chainSplit.tailMessages,
              targetMaxTokens,
              options,
            );
            if (
              estimateConversationTokens(prunedChainTail) <
              estimateConversationTokens(tailMessages)
            ) {
              return {
                ...chainSplit,
                tailMessages: prunedChainTail,
              };
            }
          }
        }
      }
      return {
        compactionId,
        coveredMessageCount: older.length,
        coveredThroughMessageId: older[older.length - 1]?.id,
        droppedCount: older.length,
        headMessages: [],
        kind: 'multi_turn',
        priorSummary: null,
        shadowedMessages: older,
        sourceMessageCount: body.length,
        tailMessages,
      };
    }
  }

  // 2. 单回合/少回合超长工具链兜底压缩（二次压缩时也会自然落入此处）
  const chainSplit = planToolChainSplit(
    body,
    compactionId,
    keepRecentToolGroups,
  );
  if (!chainSplit) return null;
  if (shouldTrimTail) {
    return {
      ...chainSplit,
      tailMessages: pruneTailToTarget(
        chainSplit.tailMessages,
        targetMaxTokens,
        options,
      ),
    };
  }
  return chainSplit;
}

function finalizeCompactedResult(
  originalMessages: CanonicalMessage[],
  split: PlannedCompactionSplit,
  summaryText: string,
  mode: 'deterministic' | 'llm',
  activeSkillIds?: string[],
): CompactionResult {
  const now = Date.now();
  const beforeTokens = estimateConversationTokens(originalMessages);
  let nextMessages: CanonicalMessage[];
  let stateSummary = summaryText;

  if (split.kind === 'multi_turn' || split.headMessages.length === 0) {
    const summaryMessage: CanonicalMessage = {
      content: summaryText,
      createdAt: now,
      id: split.compactionId,
      meta: {
        compactionId: split.compactionId,
        kind: 'compaction_summary',
      },
      role: 'user',
    };
    nextMessages = [summaryMessage, ...split.tailMessages];
  } else {
    const headCopy = split.headMessages.slice();
    const lastHead = headCopy[headCopy.length - 1];
    if (isCompactionSummaryMessage(lastHead)) {
      // 直接替换前导摘要内容，避免累计膨胀
      headCopy[headCopy.length - 1] = {
        ...lastHead,
        content: summaryText,
        id: lastHead.id || split.compactionId,
        meta: {
          ...lastHead.meta,
          compactionId: split.compactionId,
          kind: 'compaction_summary',
        },
      };
      nextMessages = [...headCopy, ...split.tailMessages];
    } else if (lastHead.role === 'user') {
      // 首条保留消息同为真实 user：替换（而非追加）其内嵌摘要段，避免 user -> user 与无限膨胀
      const { originalContent } = splitEmbeddedSummary(lastHead.content);
      const mergedContent = `${originalContent}\n\n${summaryText}`;
      headCopy[headCopy.length - 1] = {
        ...lastHead,
        content: mergedContent,
        meta: {
          ...lastHead.meta,
          compactionId: split.compactionId,
        },
      };
      stateSummary = mergedContent;
      nextMessages = [...headCopy, ...split.tailMessages];
    } else {
      const summaryMessage: CanonicalMessage = {
        content: summaryText,
        createdAt: now,
        id: split.compactionId,
        meta: {
          compactionId: split.compactionId,
          kind: 'compaction_summary',
        },
        role: 'user',
      };
      nextMessages = [...headCopy, summaryMessage, ...split.tailMessages];
    }
  }

  const afterTokens = estimateConversationTokens(nextMessages);
  const compactionState: AiCompactionState = {
    ...(activeSkillIds && activeSkillIds.length > 0
      ? { activeSkillIds: [...activeSkillIds] }
      : {}),
    coveredMessageCount: split.coveredMessageCount,
    ...(split.coveredThroughMessageId
      ? { coveredThroughMessageId: split.coveredThroughMessageId }
      : {}),
    createdAt: now,
    id: split.compactionId,
    mode,
    sourceMessageCount: split.sourceMessageCount,
    summary: stateSummary,
  };

  return {
    compacted: true,
    compactionId: split.compactionId,
    compactionState,
    droppedCount: split.droppedCount,
    messages: nextMessages,
    mode,
    savedTokens: Math.max(0, beforeTokens - afterTokens),
    summaryText,
  };
}

/**
 * 按轮次/原子工具组边界安全切分并压缩历史上下文：
 * - 多轮对话优先保留最近 `keepRecentTurns` 个完整真实用户轮次（跳过既有摘要）；
 * - 二次及以上压缩在剩余真实用户轮次不足时，自动落入工具组原子压缩；
 * - 单回合超长工具链合并/替换同一份摘要块，严格封顶 `maxSummaryChars`；
 * - 支持 `forceOverflow: true` 溢出强压模式（仅保留头部与最新 1 组原子尾单元）。
 */
export function compactConversationMessages(
  messages: CanonicalMessage[],
  options: CompactConversationOptions = {},
): CompactionResult {
  const maxSummaryChars = options.maxSummaryChars ?? DEFAULT_MAX_SUMMARY_CHARS;
  const activeSkillIds = options.activeSkillIds;
  const split = planCompactionSplit(messages, options);

  if (!split) {
    const shouldPruneForTarget =
      options.targetMaxTokens !== undefined &&
      Number.isFinite(options.targetMaxTokens) &&
      options.targetMaxTokens > 0 &&
      options.pruneTailWhenOverTarget !== false &&
      estimateConversationTokens(messages) > options.targetMaxTokens;
    if (options.forceOverflow || shouldPruneForTarget) {
      const beforeTokens = estimateConversationTokens(messages);
      const nextMessages = shouldPruneForTarget
        ? pruneTailToTarget(messages, options.targetMaxTokens, options)
        : pruneOldToolResults(messages, {
            keepRecentToolGroups: 1,
            maxCharsPerResult: 300,
            minCharsToPrune: 300,
          }).messages;
      const afterTokens = estimateConversationTokens(nextMessages);
      if (afterTokens < beforeTokens) {
        return {
          compacted: true,
          droppedCount: 0,
          messages: nextMessages,
          mode: 'deterministic',
          savedTokens: Math.max(0, beforeTokens - afterTokens),
        };
      }
    }
    return {
      compacted: false,
      droppedCount: 0,
      messages,
      mode: 'deterministic',
      savedTokens: 0,
    };
  }

  const summaryText = summarizeMessages(
    split.shadowedMessages,
    maxSummaryChars,
    activeSkillIds,
    split.priorSummary,
  );
  return finalizeCompactedResult(
    messages,
    split,
    summaryText,
    'deterministic',
    activeSkillIds,
  );
}

function buildLlmHandoffPrompt(
  split: PlannedCompactionSplit,
  maxSummaryChars: number,
  activeSkillIds?: string[],
): string {
  const lines: string[] = [
    '请将以下对话历史压缩为简洁、精确的结构化交接摘要，用于后续 Agent 继续执行任务。',
    `输出必须严格控制在 ${maxSummaryChars} 字符以内，不要复述无关寒暄或冗长 JSON。`,
    '请按以下标题组织（无内容的项可写“无”）：',
    '1. 用户目标与约束',
    '2. 已完成修改与节点/变量/方法',
    '3. 关键决策',
    '4. 未解决校验问题',
    '5. 待办下一步',
    '6. 活跃技能',
    '',
  ];
  if (activeSkillIds && activeSkillIds.length > 0) {
    lines.push(`当前活跃技能：${activeSkillIds.join(', ')}`, '');
  }
  if (split.priorSummary) {
    lines.push(
      '【既有历史摘要】',
      sliceByCodePoints(split.priorSummary, 0, 2000),
      '',
    );
  }
  lines.push('【待压缩历史片段】');
  for (const msg of split.shadowedMessages) {
    if (isCompactionSummaryMessage(msg)) {
      lines.push(`[历史摘要] ${sliceByCodePoints(msg.content, 0, 1200)}`);
    } else
      switch (msg.role) {
        case 'assistant': {
          const contentSnippet = msg.content
            ? sliceByCodePoints(msg.content, 0, 600)
            : '';
          const callNames = msg.toolCalls?.map((tc) => tc.name).join(', ');
          lines.push(
            `[助手] ${contentSnippet}${callNames ? ` (调用工具: ${callNames})` : ''}`,
          );

          break;
        }
        case 'tool': {
          const status = msg.toolError ? '失败' : '成功';
          lines.push(
            `[工具 ${msg.toolName ?? ''}(${status})] ${sliceByCodePoints(msg.content, 0, 400)}`,
          );

          break;
        }
        case 'user': {
          lines.push(
            `[用户] ${sliceByCodePoints(splitEmbeddedSummary(msg.content).originalContent, 0, 600)}`,
          );

          break;
        }
        // No default
      }
  }
  return lines.join('\n');
}

async function runWithTimeoutAndSignal(
  fn: (signal: AbortSignal) => Promise<string>,
  timeoutMs: number,
  outerSignal?: AbortSignal,
): Promise<string> {
  if (outerSignal?.aborted) {
    throw outerSignal.reason ?? new Error('Compaction aborted');
  }
  const controller = new AbortController();
  const onAbort = () => controller.abort(outerSignal?.reason);
  outerSignal?.addEventListener('abort', onAbort, { once: true });

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(controller.signal),
      new Promise<string>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort(new Error('LLM compaction timeout'));
          reject(new Error('LLM compaction timeout'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    outerSignal?.removeEventListener('abort', onAbort);
  }
}

/**
 * 混合压缩入口：
 * - 先执行结构化切分；
 * - 若提供 `summarize` 回调，尝试生成结构化交接摘要并做超时保护与体积缩减校验；
 * - 任一环节失败/超时/摘要未缩小/未提供回调时，自动回退至确定性摘要。
 */
export async function compactContextWithLlm(
  params: LlmCompactionParams,
): Promise<LlmCompactionResult> {
  const maxSummaryChars = params.maxSummaryChars ?? DEFAULT_MAX_SUMMARY_CHARS;
  const split = planCompactionSplit(params.messages, params);

  if (!split) {
    const fallback = compactConversationMessages(params.messages, params);
    return { ...fallback, mode: 'deterministic' };
  }

  const summarizeFn = params.summarize;
  if (summarizeFn && !params.signal?.aborted) {
    try {
      const prompt = buildLlmHandoffPrompt(
        split,
        maxSummaryChars,
        params.activeSkillIds,
      );
      const raw = await runWithTimeoutAndSignal(
        (sig) => summarizeFn(prompt, sig),
        params.timeoutMs ?? DEFAULT_LLM_TIMEOUT_MS,
        params.signal,
      );
      const trimmed = (raw ?? '').trim();
      if (trimmed.length > 0) {
        const withHeader = trimmed.startsWith(COMPACTION_SUMMARY_HEADER)
          ? trimmed
          : `${COMPACTION_SUMMARY_HEADER}\n${trimmed}`;
        const capped = capSummaryText(withHeader, maxSummaryChars);
        const shadowedTokens = estimateConversationTokens(
          split.shadowedMessages,
        );
        const summaryTokens = estimateTextTokens(capped);
        // 收缩校验：摘要必须严格小于被遮蔽片段（若无前序摘要重叠，否则按含前序摘要口径校验）
        const priorTokens = split.priorSummary
          ? estimateTextTokens(split.priorSummary)
          : 0;
        if (summaryTokens < shadowedTokens + priorTokens) {
          const result = finalizeCompactedResult(
            params.messages,
            split,
            capped,
            'llm',
            params.activeSkillIds,
          );
          return { ...result, mode: 'llm' };
        }
      }
    } catch {
      // 超时/取消/上游异常自动回退确定性压缩
    }
  }

  const deterministicSummary = summarizeMessages(
    split.shadowedMessages,
    maxSummaryChars,
    params.activeSkillIds,
    split.priorSummary,
  );
  const fallback = finalizeCompactedResult(
    params.messages,
    split,
    deterministicSummary,
    'deterministic',
    params.activeSkillIds,
  );
  return { ...fallback, mode: 'deterministic' };
}

/**
 * 非破坏性投影持久化压缩检查点：
 * 保持原始 `fullMessages` 不变（供 UI 完整展示），仅在发送给模型时重放稳定压缩前缀。
 */
export function applyCompactionState(
  fullMessages: CanonicalMessage[],
  compactionState?: AiCompactionState | null,
): CanonicalMessage[] {
  if (!compactionState || !compactionState.summary) {
    return fullMessages.slice();
  }

  const nonSystem = fullMessages.filter((m) => m.role !== 'system');
  let splitIndex = -1;

  if (compactionState.coveredThroughMessageId) {
    const foundIdx = nonSystem.findIndex(
      (m) => m.id === compactionState.coveredThroughMessageId,
    );
    if (foundIdx !== -1) {
      splitIndex = foundIdx + 1;
    }
  }

  if (
    splitIndex === -1 &&
    compactionState.coveredMessageCount > 0 &&
    compactionState.coveredMessageCount <= nonSystem.length
  ) {
    splitIndex = compactionState.coveredMessageCount;
  }

  if (splitIndex <= 0 || splitIndex > nonSystem.length) {
    return fullMessages.slice();
  }

  const tail = nonSystem.slice(splitIndex);
  const summaryMessage: CanonicalMessage = {
    content: compactionState.summary,
    createdAt: compactionState.createdAt,
    id: compactionState.id,
    meta: {
      compactionId: compactionState.id,
      kind: 'compaction_summary',
    },
    role: 'user',
  };

  return [summaryMessage, ...tail];
}
