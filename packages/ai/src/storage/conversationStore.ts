import type {
  AiCompactionState,
  AiMode,
  CanonicalMessage,
  SkillActivation,
} from '@aigen-designer/types';

import { sliceByCodePoints } from '../context/outputTruncator';

export interface AiConversation {
  activeSkillIds?: SkillActivation[];
  compactionState?: AiCompactionState;
  id: string;
  messages: CanonicalMessage[];
  mode: AiMode;
  title: string;
  updatedAt: number;
}

export interface SaveConversationsOptions {
  /** 当前正在查看的会话 ID（配额紧张时优先保护该会话不被裁切或淘汰） */
  activeConversationId?: string;
  /** 保存失败（无法在优雅降级后继续写入）时的错误回调 */
  onSaveError?: (error: Error) => void;
}

const CONVERSATIONS_STORAGE_KEY = 'aigen-ai-conversations-v1';
const MAX_CONVERSATIONS = 30;
let lastSaveError: null | string = null;

function getSafeStorage() {
  if (globalThis.localStorage === undefined) return null;
  return globalThis.localStorage;
}

function normalizeCompactionState(raw: unknown): AiCompactionState | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as Record<string, unknown>;
  const id = typeof candidate.id === 'string' ? candidate.id : '';
  const summary =
    typeof candidate.summary === 'string' ? candidate.summary : '';
  const coveredMessageCount =
    typeof candidate.coveredMessageCount === 'number' &&
    Number.isFinite(candidate.coveredMessageCount) &&
    candidate.coveredMessageCount >= 0
      ? Math.floor(candidate.coveredMessageCount)
      : -1;
  const sourceMessageCount =
    typeof candidate.sourceMessageCount === 'number' &&
    Number.isFinite(candidate.sourceMessageCount) &&
    candidate.sourceMessageCount >= 0
      ? Math.floor(candidate.sourceMessageCount)
      : -1;
  const createdAt =
    typeof candidate.createdAt === 'number' &&
    Number.isFinite(candidate.createdAt)
      ? candidate.createdAt
      : 0;
  const mode =
    candidate.mode === 'llm' || candidate.mode === 'deterministic'
      ? candidate.mode
      : null;

  if (
    !id ||
    !summary ||
    coveredMessageCount < 0 ||
    sourceMessageCount < 0 ||
    !mode
  ) {
    return undefined;
  }

  return {
    ...(Array.isArray(candidate.activeSkillIds)
      ? {
          activeSkillIds: candidate.activeSkillIds.filter(
            (s): s is string => typeof s === 'string',
          ),
        }
      : {}),
    coveredMessageCount,
    ...(typeof candidate.coveredThroughMessageId === 'string'
      ? { coveredThroughMessageId: candidate.coveredThroughMessageId }
      : {}),
    createdAt,
    id,
    mode,
    sourceMessageCount,
    summary,
  };
}

export function getLastConversationSaveError(): null | string {
  return lastSaveError;
}

export function createEmptyConversation(
  mode: AiMode = 'agent',
): AiConversation {
  return {
    activeSkillIds: [],
    id: `conv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    messages: [],
    mode,
    title: '新会话',
    updatedAt: Date.now(),
  };
}

export function loadConversations(): AiConversation[] {
  const storage = getSafeStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(CONVERSATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AiConversation[];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((conv) => ({
      ...conv,
      activeSkillIds: Array.isArray(conv.activeSkillIds)
        ? conv.activeSkillIds
        : [],
      compactionState: normalizeCompactionState(conv.compactionState),
    }));
  } catch {
    return [];
  }
}

function stripPatchSnapshots(conv: AiConversation): AiConversation {
  return {
    ...conv,
    messages: conv.messages.map((msg) => {
      if (!msg.patch) return msg;
      const { nextSchema: _n, prevSchema: _p, ...summaryOnly } = msg.patch;
      return {
        ...msg,
        patch: {
          ...summaryOnly,
          nextSchema: { schemas: [] },
          prevSchema: { schemas: [] },
        },
      };
    }),
  };
}

function shrinkLargeMessages(
  conv: AiConversation,
  keepTailCount: number,
): AiConversation {
  const cutoff = Math.max(0, conv.messages.length - keepTailCount);
  return {
    ...conv,
    messages: conv.messages.map((msg, idx) => {
      if (idx >= cutoff) return msg;
      let next = msg;
      if (msg.role === 'tool' && msg.content.length > 600) {
        next = {
          ...next,
          content: `${sliceByCodePoints(msg.content, 0, 400)}\n...[本地存储配额紧张，已折叠旧工具输出]...`,
        };
      }
      if (next.reasoningContent && next.reasoningContent.length > 300) {
        next = {
          ...next,
          reasoningContent: `${sliceByCodePoints(next.reasoningContent, 0, 200)}...`,
        };
      }
      return next;
    }),
  };
}

function tryWrite(storage: Storage, payload: AiConversation[]): boolean {
  storage.setItem(CONVERSATIONS_STORAGE_KEY, JSON.stringify(payload));
  return true;
}

/**
 * 持久化会话列表到 localStorage：
 * - 默认剥离 patch 原始快照；
 * - 遇到配额超出（QuotaExceededError）时依次优雅降级：
 *   1) 折叠非当前会话的历史大体积工具输出与思考文本；
 *   2) 折叠全部会话（除当前会话末尾 6 条外）的大体积输出；
 *   3) 逐条淘汰最旧的非当前会话直至写入成功；
 *   4) 仍失败则记录警告与 lastSaveError 并返回 false（不再静默吞掉）。
 */
export function saveConversations(
  list: AiConversation[],
  options: SaveConversationsOptions = {},
): boolean {
  const storage = getSafeStorage();
  if (!storage) return false;

  const base = list.slice(0, MAX_CONVERSATIONS).map(stripPatchSnapshots);
  const activeId = options.activeConversationId;
  let lastErr: unknown = null;

  // Step 1: 正常写入
  try {
    tryWrite(storage, base);
    lastSaveError = null;
    return true;
  } catch (firstError) {
    lastErr = firstError;
    console.warn(
      '[aigen-ai] 会话写入 localStorage 失败，启动配额优雅降级:',
      firstError,
    );
  }

  // Step 2: 折叠非当前会话的大体积工具输出
  const degradedOthers = base.map((conv, idx) => {
    const isProtected = activeId ? conv.id === activeId : idx === 0;
    return isProtected ? conv : shrinkLargeMessages(conv, 2);
  });
  try {
    tryWrite(storage, degradedOthers);
    lastSaveError = null;
    return true;
  } catch (error) {
    lastErr = error;
  }

  // Step 3: 对受保护会话也折叠较早的大体积输出
  const degradedAll = degradedOthers.map((conv, idx) => {
    const isProtected = activeId ? conv.id === activeId : idx === 0;
    return isProtected
      ? shrinkLargeMessages(conv, 6)
      : shrinkLargeMessages(conv, 0);
  });
  try {
    tryWrite(storage, degradedAll);
    lastSaveError = null;
    return true;
  } catch (error) {
    lastErr = error;
  }

  // Step 4: 逐条淘汰最旧的非当前会话
  const remaining = degradedAll.slice();
  while (remaining.length > 1) {
    let evictIdx = remaining.length - 1;
    if (activeId && remaining[evictIdx].id === activeId) {
      evictIdx = remaining.length - 2;
    }
    remaining.splice(evictIdx, 1);
    try {
      tryWrite(storage, remaining);
      lastSaveError = null;
      return true;
    } catch (error) {
      lastErr = error;
    }
  }

  // Step 5: 彻底失败，记录明确错误并通知调用方
  const err =
    lastErr instanceof Error
      ? lastErr
      : new Error(String(lastErr ?? 'localStorage quota exceeded'));
  lastSaveError = err.message;
  console.warn('[aigen-ai] 会话持久化彻底失败（降级后仍超出配额）:', err);
  options.onSaveError?.(err);
  return false;
}
