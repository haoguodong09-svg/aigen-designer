import type {
  ComponentSchema,
  DraftRecord,
  DraftStorageAdapter,
  PageSchema,
} from '@aigen-designer/types';

import { computed, getCurrentScope, onScopeDispose, ref } from 'vue';

import { scheduleIdleTask } from '@aigen-designer/preview';
import { deepToRaw, normalizeImportedPageSchema } from '@aigen-designer/utils';

export const DRAFT_STORAGE_PREFIX = 'aigen-designer:draft:';
/** 草稿过期时间：7 天 */
export const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** 最大保留草稿数量 */
export const MAX_DRAFT_ENTRIES = 10;
/** 自动保存防抖延迟（毫秒） */
export const DRAFT_SAVE_DEBOUNCE_MS = 600;

export function buildDraftStorageKey(scopeKey: string): string {
  const trimmed = scopeKey.trim();
  if (!trimmed) return '';
  return trimmed.startsWith(DRAFT_STORAGE_PREFIX)
    ? trimmed
    : `${DRAFT_STORAGE_PREFIX}${trimmed}`;
}

/**
 * 32 位 FNV-1a 快速确定性哈希
 */
export function fnv1aHash(input: string): string {
  let hash = 2_166_136_261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.codePointAt(i) ?? 0;
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function serializePageSchema(schema: PageSchema): {
  hash: string;
  rawJson: string;
} {
  const raw = deepToRaw(schema) as PageSchema;
  const rawJson = JSON.stringify(raw);
  return {
    hash: fnv1aHash(rawJson),
    rawJson,
  };
}

/**
 * 计算 PageSchema 的确定性哈希（单遍 deepToRaw + JSON.stringify + FNV-1a）
 */
export function computeSchemaHash(schema: PageSchema): string {
  try {
    return serializePageSchema(schema).hash;
  } catch {
    return '';
  }
}

export function isValidDraftRecord(value: unknown): value is DraftRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const record = value as Partial<DraftRecord>;
  if (record.version !== 1) return false;
  if (
    typeof record.updatedAt !== 'number' ||
    !Number.isFinite(record.updatedAt)
  ) {
    return false;
  }
  if (typeof record.baseSchemaHash !== 'string') return false;
  if (
    !record.schema ||
    typeof record.schema !== 'object' ||
    Array.isArray(record.schema)
  ) {
    return false;
  }
  if (!Array.isArray(record.schema.schemas)) return false;
  if (
    record.previewSessionId !== undefined &&
    typeof record.previewSessionId !== 'string'
  ) {
    return false;
  }
  if (record.restored !== undefined && typeof record.restored !== 'boolean') {
    return false;
  }
  return true;
}

function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: number; name?: string };
  return (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err.code === 22 ||
    err.code === 1014
  );
}

interface DraftEntryMeta {
  key: string;
  updatedAt: number;
}

function collectDraftEntries(
  storage: Storage,
  excludeKey?: string,
  now = Date.now(),
  ttlMs = DRAFT_TTL_MS,
): { expiredKeys: string[]; validEntries: DraftEntryMeta[] } {
  const matchedKeys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key || !key.startsWith(DRAFT_STORAGE_PREFIX)) continue;
    if (excludeKey && key === excludeKey) continue;
    matchedKeys.push(key);
  }

  const expiredKeys: string[] = [];
  const validEntries: DraftEntryMeta[] = [];

  for (const key of matchedKeys) {
    const raw = storage.getItem(key);
    if (!raw) {
      expiredKeys.push(key);
      continue;
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!isValidDraftRecord(parsed)) {
        expiredKeys.push(key);
        continue;
      }
      if (now - parsed.updatedAt > ttlMs) {
        expiredKeys.push(key);
        continue;
      }
      validEntries.push({ key, updatedAt: parsed.updatedAt });
    } catch {
      expiredKeys.push(key);
    }
  }

  validEntries.sort((a, b) => a.updatedAt - b.updatedAt);
  return { expiredKeys, validEntries };
}

function pruneDraftStorage(
  storage: Storage,
  activeKey: string,
  maxEntries: number,
  now = Date.now(),
  ttlMs = DRAFT_TTL_MS,
): number {
  let removed = 0;
  const { expiredKeys, validEntries } = collectDraftEntries(
    storage,
    activeKey,
    now,
    ttlMs,
  );

  for (const key of expiredKeys) {
    storage.removeItem(key);
    removed++;
  }

  // activeKey 自身占 1 个名额，因此其它条目最多保留 maxEntries - 1 条
  const maxOthers = Math.max(0, maxEntries - 1);
  if (validEntries.length > maxOthers) {
    const excess = validEntries.length - maxOthers;
    for (let i = 0; i < excess; i++) {
      storage.removeItem(validEntries[i].key);
      removed++;
    }
  }
  return removed;
}

/**
 * 创建基于 localStorage 的默认草稿适配器：
 * - 独立命名空间 aigen-designer:draft:<scopeKey>
 * - 7 天 TTL 过期自动清理
 * - 最多保留 10 条草稿
 * - QuotaExceededError 时按 updatedAt 淘汰最旧草稿并重试
 */
export function createLocalStorageDraftAdapter(
  options: {
    maxEntries?: number;
    storage?: Storage;
    ttlMs?: number;
  } = {},
): DraftStorageAdapter {
  const maxEntries = options.maxEntries ?? MAX_DRAFT_ENTRIES;
  const ttlMs = options.ttlMs ?? DRAFT_TTL_MS;

  const getStorage = (): null | Storage => {
    if (options.storage) return options.storage;
    if (typeof window === 'undefined') return null;
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  };

  return {
    clear(key: string): void {
      const storage = getStorage();
      const storageKey = buildDraftStorageKey(key);
      if (!storage || !storageKey) return;
      try {
        storage.removeItem(storageKey);
      } catch {
        // 忽略受限存储环境异常
      }
    },

    load(key: string): DraftRecord | null {
      const storage = getStorage();
      const storageKey = buildDraftStorageKey(key);
      if (!storage || !storageKey) return null;
      try {
        const raw = storage.getItem(storageKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as unknown;
        if (!isValidDraftRecord(parsed)) {
          storage.removeItem(storageKey);
          return null;
        }
        if (Date.now() - parsed.updatedAt > ttlMs) {
          storage.removeItem(storageKey);
          return null;
        }
        return parsed;
      } catch {
        try {
          storage.removeItem(storageKey);
        } catch {
          // 忽略受限存储环境异常
        }
        return null;
      }
    },

    save(key: string, record: DraftRecord): boolean {
      const storage = getStorage();
      const storageKey = buildDraftStorageKey(key);
      if (!storage || !storageKey) return false;

      let serialized = '';
      try {
        serialized = JSON.stringify(record);
      } catch {
        return false;
      }

      const now = Date.now();
      try {
        storage.setItem(storageKey, serialized);
        pruneDraftStorage(storage, storageKey, maxEntries, now, ttlMs);
        return true;
      } catch (error) {
        if (!isQuotaExceededError(error)) {
          return false;
        }
        try {
          // 先清理过期/损坏记录，再尝试写入
          const { expiredKeys, validEntries } = collectDraftEntries(
            storage,
            storageKey,
            now,
            ttlMs,
          );
          for (const expiredKey of expiredKeys) {
            storage.removeItem(expiredKey);
          }
          try {
            storage.setItem(storageKey, serialized);
            pruneDraftStorage(storage, storageKey, maxEntries, now, ttlMs);
            return true;
          } catch {
            // 空间仍不足：按 updatedAt 从旧到新逐条淘汰其它草稿直至写入成功
            for (const entry of validEntries) {
              storage.removeItem(entry.key);
              try {
                storage.setItem(storageKey, serialized);
                pruneDraftStorage(storage, storageKey, maxEntries, now, ttlMs);
                return true;
              } catch {
                // 继续淘汰下一条最旧草稿
              }
            }
          }
        } catch {
          return false;
        }
        return false;
      }
    },
  };
}

export function formatDraftTime(timestamp: number): string {
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export interface UseDraftPersistenceOptions {
  beforeUnloadGuard?: () => boolean | undefined;
  debounceMs?: number;
  draftKey?: () => string | undefined;
  draftMode?: () => 'prompt' | 'silent' | undefined;
  draftStorage?: () => DraftStorageAdapter | undefined;
  getPreviewSessionId?: () => string | undefined;
  onAfterRestore?: (record: DraftRecord) => void;
  onBeforeRestore?: () => void;
  pageManager: {
    pageSchema: PageSchema;
    setPageSchema: (schema: PageSchema) => void;
  };
  pageSchema: PageSchema;
  revoke: {
    push: (
      type?: Record<string, unknown> | string,
      isImportant?: boolean,
    ) => void;
  };
  setSelectedNode: (schema?: ComponentSchema) => void;
}

const defaultStorageAdapter = createLocalStorageDraftAdapter();

export function useDraftPersistence(options: UseDraftPersistenceOptions) {
  const debounceMs = options.debounceMs ?? DRAFT_SAVE_DEBOUNCE_MS;

  const pendingDraft = ref<DraftRecord | null>(null);
  const hasDirtyChanges = ref(false);
  const storageWarning = ref<null | string>(null);

  const resolvedScopeKey = computed(() => {
    const rawKey = options.draftKey?.()?.trim();
    if (rawKey) return buildDraftStorageKey(rawKey);
    if (options.draftStorage?.()) return buildDraftStorageKey('default');
    return '';
  });

  const enabled = computed(() => Boolean(resolvedScopeKey.value));

  const getAdapter = (): DraftStorageAdapter =>
    options.draftStorage?.() ?? defaultStorageAdapter;

  const getMode = (): 'prompt' | 'silent' => options.draftMode?.() ?? 'prompt';

  const shouldGuardBeforeUnload = (): boolean => {
    if (!enabled.value) return false;
    return options.beforeUnloadGuard?.() !== false;
  };

  let baselineHash = '';
  let lastSavedHash = '';
  let isApplyingDraft = false;
  let saveTimer: null | ReturnType<typeof setTimeout> = null;
  let cancelIdleSave: (() => void) | null = null;
  let disposed = false;

  function clearScheduledSave(): void {
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (cancelIdleSave) {
      cancelIdleSave();
      cancelIdleSave = null;
    }
  }

  function applyDraftRecord(
    record: DraftRecord,
    applyOptions?: { markRestored?: boolean },
  ): boolean {
    const scopeKey = resolvedScopeKey.value;
    try {
      const normalized = normalizeImportedPageSchema(record.schema);
      isApplyingDraft = true;
      options.onBeforeRestore?.();
      options.pageManager.setPageSchema(normalized);
      const rootNode = options.pageManager.pageSchema.schemas[0];
      options.setSelectedNode(rootNode);
      options.revoke.push('恢复草稿', true);
      options.onAfterRestore?.(record);

      const restoredHash = computeSchemaHash(options.pageSchema);
      // 保留 baselineHash 为已保存基线，仅同步 lastSavedHash：恢复后尚未手动保存的内容仍处于未保存脏状态
      lastSavedHash = restoredHash;
      hasDirtyChanges.value = restoredHash !== baselineHash;
      pendingDraft.value = null;
      storageWarning.value = null;
      // prompt 模式下用户显式恢复后落盘 restored: true 检查点：无改动刷新时静默续接而不重复弹横幅，且不丢失未保存内容
      if (applyOptions?.markRestored && scopeKey) {
        getAdapter().save(scopeKey, {
          ...record,
          restored: true,
        });
      }
      return true;
    } catch {
      storageWarning.value = '本地草稿数据损坏，已自动忽略。';
      if (scopeKey) {
        getAdapter().clear(scopeKey);
      }
      pendingDraft.value = null;
      return false;
    } finally {
      isApplyingDraft = false;
    }
  }

  function flushSave(): boolean {
    if (disposed || !enabled.value || isApplyingDraft) return false;
    // 未处理的恢复横幅存在时，避免误覆盖用户尚未决策的历史草稿
    if (pendingDraft.value !== null) return false;

    clearScheduledSave();

    const scopeKey = resolvedScopeKey.value;
    if (!scopeKey) return false;

    let serialized: { hash: string; rawJson: string };
    try {
      serialized = serializePageSchema(options.pageSchema);
    } catch {
      return false;
    }

    const isDirty = serialized.hash !== baselineHash;
    hasDirtyChanges.value = isDirty;

    // 回到基线状态时清理本地草稿，避免下次打开误提示
    if (!isDirty) {
      if (lastSavedHash !== serialized.hash) {
        getAdapter().clear(scopeKey);
        lastSavedHash = serialized.hash;
      }
      storageWarning.value = null;
      return true;
    }

    if (serialized.hash === lastSavedHash) {
      return true;
    }

    const previewSessionId = options.getPreviewSessionId?.();
    const record: DraftRecord = {
      baseSchemaHash: baselineHash,
      ...(previewSessionId ? { previewSessionId } : {}),
      schema: JSON.parse(serialized.rawJson) as PageSchema,
      updatedAt: Date.now(),
      version: 1,
    };

    const ok = getAdapter().save(scopeKey, record);
    if (ok) {
      lastSavedHash = serialized.hash;
      storageWarning.value = null;
    } else {
      storageWarning.value =
        '本地草稿保存失败（可能超出浏览器存储配额），请及时手动保存。';
    }
    return ok;
  }

  function scheduleSave(): void {
    if (disposed || !enabled.value || isApplyingDraft) return;
    if (pendingDraft.value !== null) return;

    hasDirtyChanges.value = true;
    clearScheduledSave();

    saveTimer = setTimeout(() => {
      saveTimer = null;
      cancelIdleSave = scheduleIdleTask(() => {
        cancelIdleSave = null;
        flushSave();
      }, 400);
    }, debounceMs);
  }

  function restoreDraft(): boolean {
    const draft = pendingDraft.value;
    if (!draft) return false;
    clearScheduledSave();
    return applyDraftRecord(draft, { markRestored: true });
  }

  function discardDraft(): void {
    clearScheduledSave();
    const scopeKey = resolvedScopeKey.value;
    if (scopeKey) {
      getAdapter().clear(scopeKey);
    }
    const currentHash = computeSchemaHash(options.pageSchema);
    baselineHash = currentHash;
    lastSavedHash = currentHash;
    hasDirtyChanges.value = false;
    pendingDraft.value = null;
    storageWarning.value = null;
  }

  function markClean(): void {
    clearScheduledSave();
    const scopeKey = resolvedScopeKey.value;
    if (scopeKey) {
      getAdapter().clear(scopeKey);
    }
    const currentHash = computeSchemaHash(options.pageSchema);
    baselineHash = currentHash;
    lastSavedHash = currentHash;
    hasDirtyChanges.value = false;
    pendingDraft.value = null;
    storageWarning.value = null;
  }

  function dismissWarning(): void {
    storageWarning.value = null;
  }

  function handlePageHide(): void {
    flushSave();
  }

  function handleVisibilityChange(): void {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'hidden'
    ) {
      flushSave();
    }
  }

  function handleBeforeUnload(event: BeforeUnloadEvent): void {
    if (!shouldGuardBeforeUnload()) return;
    flushSave();
    if (!hasDirtyChanges.value) return;
    event.preventDefault();
    event.returnValue = '';
  }

  let listenersAttached = false;

  function attachListeners(): void {
    if (listenersAttached || typeof window === 'undefined' || !enabled.value) {
      return;
    }
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    listenersAttached = true;
  }

  function detachListeners(): void {
    if (!listenersAttached || typeof window === 'undefined') return;
    window.removeEventListener('pagehide', handlePageHide);
    window.removeEventListener('beforeunload', handleBeforeUnload);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    listenersAttached = false;
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    clearScheduledSave();
    detachListeners();
  }

  // 初始化基线与草稿探测
  if (enabled.value) {
    const scopeKey = resolvedScopeKey.value;
    const initialHash = computeSchemaHash(options.pageSchema);
    baselineHash = initialHash;
    lastSavedHash = initialHash;

    const existing = getAdapter().load(scopeKey);
    if (existing) {
      const draftHash = computeSchemaHash(existing.schema);
      if (draftHash && draftHash !== initialHash) {
        if (getMode() === 'silent' || existing.restored === true) {
          applyDraftRecord(existing);
        } else {
          pendingDraft.value = existing;
        }
      } else {
        // 与当前默认 schema 一致的过期草稿静默清理
        getAdapter().clear(scopeKey);
      }
    }

    attachListeners();
  }

  if (getCurrentScope()) {
    onScopeDispose(dispose);
  }

  return {
    discardDraft,
    dismissWarning,
    dispose,
    enabled,
    flushSave,
    hasDirtyChanges,
    markClean,
    pendingDraft,
    restoreDraft,
    scheduleSave,
    storageWarning,
  };
}
