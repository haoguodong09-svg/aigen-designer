import type { SkillDefinition } from '@aigen-designer/types';

import type {
  PersistedSkillsState,
  SkillStoreOperationResult,
  SkillValidationError,
} from './types';

import { isValidSkillId } from './frontmatter';
import {
  MAX_SKILL_BODY_CHARS,
  MAX_TOTAL_SKILLS_CHARS,
  SKILLS_STORAGE_KEY,
  SKILLS_STORAGE_VERSION,
} from './types';

export interface SyncStorageLike {
  getItem: (key: string) => null | string;
  removeItem?: (key: string) => void;
  setItem: (key: string, value: string) => void;
}

export interface SkillStoreOptions {
  maxBodyChars?: number;
  maxTotalChars?: number;
  storage?: null | SyncStorageLike;
  storageKey?: string;
}

export function createEmptySkillsState(): PersistedSkillsState {
  return {
    disabledSkillIds: [],
    userSkills: [],
    version: SKILLS_STORAGE_VERSION,
  };
}

function detectLocalStorage(): null | SyncStorageLike {
  try {
    if (globalThis.localStorage === undefined) return null;
    const probeKey = `${SKILLS_STORAGE_KEY}:probe`;
    globalThis.localStorage.setItem(probeKey, '1');
    globalThis.localStorage.removeItem(probeKey);
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function cloneState(state: PersistedSkillsState): PersistedSkillsState {
  return {
    disabledSkillIds: [...state.disabledSkillIds],
    userSkills: state.userSkills.map((s) => ({
      ...s,
      keywords: s.keywords ? [...s.keywords] : undefined,
      manifest: {
        ...s.manifest,
        allowedTools: s.manifest.allowedTools
          ? [...s.manifest.allowedTools]
          : undefined,
        metadata: s.manifest.metadata ? { ...s.manifest.metadata } : undefined,
      },
      resources: s.resources
        ? Object.fromEntries(
            Object.entries(s.resources).map(([k, v]) => [k, { ...v }]),
          )
        : undefined,
    })),
    version: SKILLS_STORAGE_VERSION,
  };
}

function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: number; name?: string };
  return (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err.code === 22 ||
    err.code === 1014
  );
}

/**
 * 独立于 configStore.ts 的 Skills 持久化存储（key: aigen-ai-skills-v1）
 * - 单 Skill 正文默认上限 8,000 字符（低于 outputTruncator 12,000 字符上限）
 * - 无 localStorage 时自动降级为内存存储
 * - 预留 async 接口以便二期平滑扩展 IndexedDB
 */
export class SkillStore {
  private readonly maxBodyChars: number;
  private readonly maxTotalChars: number;
  private memoryState: PersistedSkillsState = createEmptySkillsState();
  private readonly storage: null | SyncStorageLike;
  private readonly storageKey: string;
  private usingMemoryFallback: boolean;

  constructor(options: SkillStoreOptions = {}) {
    this.maxBodyChars = options.maxBodyChars ?? MAX_SKILL_BODY_CHARS;
    this.maxTotalChars = options.maxTotalChars ?? MAX_TOTAL_SKILLS_CHARS;
    this.storageKey = options.storageKey ?? SKILLS_STORAGE_KEY;
    if (options.storage === null) {
      this.storage = null;
      this.usingMemoryFallback = true;
    } else if (options.storage) {
      this.storage = options.storage;
      this.usingMemoryFallback = false;
    } else {
      const detected = detectLocalStorage();
      this.storage = detected;
      this.usingMemoryFallback = detected === null;
    }
  }

  isUsingMemoryFallback(): boolean {
    return this.usingMemoryFallback;
  }

  load(): PersistedSkillsState {
    if (!this.storage) {
      return cloneState(this.memoryState);
    }
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return createEmptySkillsState();
      const parsed = JSON.parse(raw) as Partial<PersistedSkillsState>;
      if (parsed?.version !== SKILLS_STORAGE_VERSION) {
        return createEmptySkillsState();
      }
      const disabledSkillIds = Array.isArray(parsed.disabledSkillIds)
        ? parsed.disabledSkillIds.filter(
            (id): id is string => typeof id === 'string' && id.trim() !== '',
          )
        : [];
      const userSkills = Array.isArray(parsed.userSkills)
        ? parsed.userSkills.filter(
            (skill): skill is SkillDefinition =>
              Boolean(skill) &&
              typeof skill.id === 'string' &&
              typeof skill.body === 'string' &&
              Boolean(skill.manifest) &&
              typeof skill.manifest.name === 'string' &&
              typeof skill.manifest.description === 'string',
          )
        : [];
      const normalized: PersistedSkillsState = {
        disabledSkillIds: Array.from(new Set(disabledSkillIds)),
        userSkills: userSkills.map((s) => ({ ...s, source: 'user' })),
        version: SKILLS_STORAGE_VERSION,
      };
      this.memoryState = cloneState(normalized);
      return normalized;
    } catch {
      return cloneState(this.memoryState);
    }
  }

  async loadAsync(): Promise<PersistedSkillsState> {
    return await Promise.resolve(this.load());
  }

  save(state: PersistedSkillsState): SkillStoreOperationResult {
    for (const skill of state.userSkills) {
      const validationErr = this.validateSkill(skill);
      if (validationErr) {
        return { error: validationErr, ok: false, persisted: false };
      }
    }

    const normalized: PersistedSkillsState = {
      disabledSkillIds: Array.from(new Set(state.disabledSkillIds)),
      userSkills: state.userSkills.map((s) => ({ ...s, source: 'user' })),
      version: SKILLS_STORAGE_VERSION,
    };

    const serialized = JSON.stringify(normalized);
    if (serialized.length > this.maxTotalChars) {
      return {
        error: {
          code: 'quota_exceeded',
          message: `自定义技能总存储体积（${serialized.length} 字符）超出上限（${this.maxTotalChars} 字符），请精简正文或删除部分技能后重试`,
        },
        ok: false,
        persisted: false,
      };
    }

    if (!this.storage) {
      this.memoryState = cloneState(normalized);
      this.usingMemoryFallback = true;
      return { ok: true, persisted: false };
    }

    try {
      this.storage.setItem(this.storageKey, serialized);
      this.memoryState = cloneState(normalized);
      this.usingMemoryFallback = false;
      return { ok: true, persisted: true };
    } catch (error) {
      if (isQuotaError(error)) {
        return {
          error: {
            code: 'quota_exceeded',
            message:
              '浏览器本地存储空间不足，无法保存自定义技能，请清理空间或删除部分技能后重试',
          },
          ok: false,
          persisted: false,
        };
      }
      this.memoryState = cloneState(normalized);
      this.usingMemoryFallback = true;
      return {
        error: {
          code: 'storage_unavailable',
          message: '本地存储不可用，已自动降级为当前会话内存保存',
        },
        ok: true,
        persisted: false,
      };
    }
  }

  async saveAsync(
    state: PersistedSkillsState,
  ): Promise<SkillStoreOperationResult> {
    return await Promise.resolve(this.save(state));
  }

  validateSkill(skill: SkillDefinition): null | SkillValidationError {
    if (!skill.id || !isValidSkillId(skill.id)) {
      return {
        code: 'invalid_id',
        message: `Skill ID "${skill.id}" 非法（仅允许字母、数字、-、_，且以字母或数字开头，长度 1-64）`,
      };
    }
    if (!skill.manifest?.name?.trim()) {
      return {
        code: 'invalid_manifest',
        message: `Skill "${skill.id}" 缺少必填字段 manifest.name`,
      };
    }
    if (!skill.manifest?.description?.trim()) {
      return {
        code: 'invalid_manifest',
        message: `Skill "${skill.id}" 缺少必填字段 manifest.description`,
      };
    }
    if (skill.body.length > this.maxBodyChars) {
      return {
        code: 'body_too_large',
        message: `Skill "${skill.id}" 正文长度 ${skill.body.length} 字符超出上限 ${this.maxBodyChars} 字符`,
      };
    }
    return null;
  }
}
