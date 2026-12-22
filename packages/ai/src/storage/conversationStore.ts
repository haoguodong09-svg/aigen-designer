import type {
  AiMode,
  CanonicalMessage,
  SkillActivation,
} from '@aigen-designer/types';

export interface AiConversation {
  activeSkillIds?: SkillActivation[];
  id: string;
  messages: CanonicalMessage[];
  mode: AiMode;
  title: string;
  updatedAt: number;
}

const CONVERSATIONS_STORAGE_KEY = 'aigen-ai-conversations-v1';
const MAX_CONVERSATIONS = 30;

function getSafeStorage() {
  if (globalThis.localStorage === undefined) return null;
  return globalThis.localStorage;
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
    }));
  } catch {
    return [];
  }
}

export function saveConversations(list: AiConversation[]): void {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    // 剥离大体积 patch 原始快照避免撑爆 localStorage
    const sanitized = list.slice(0, MAX_CONVERSATIONS).map((conv) => ({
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
    }));
    storage.setItem(CONVERSATIONS_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // 忽略配额超出异常
  }
}
