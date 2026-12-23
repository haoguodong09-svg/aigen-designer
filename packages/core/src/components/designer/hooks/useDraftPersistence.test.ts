import type {
  DraftRecord,
  DraftStorageAdapter,
  PageSchema,
} from '@aigen-designer/types';

import { effectScope, reactive } from 'vue';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildDraftStorageKey,
  computeSchemaHash,
  createLocalStorageDraftAdapter,
  DRAFT_SAVE_DEBOUNCE_MS,
  DRAFT_STORAGE_PREFIX,
  DRAFT_TTL_MS,
  formatDraftTime,
  MAX_DRAFT_ENTRIES,
  useDraftPersistence,
} from './useDraftPersistence';

function createBaseSchema(childLabel?: string): PageSchema {
  return {
    canvas: { mode: 'desktop' },
    methods: {},
    schemas: [
      {
        id: 'root',
        label: '页面',
        props: {},
        type: 'page',
        children: childLabel
          ? [
              {
                id: 'input_1',
                label: childLabel,
                props: {},
                type: 'input',
              },
            ]
          : [],
      },
    ],
  };
}

function createHarness(
  options: {
    beforeUnloadGuard?: boolean;
    draftKey?: string;
    draftMode?: 'prompt' | 'silent';
    draftStorage?: DraftStorageAdapter;
    getPreviewSessionId?: () => string | undefined;
    initialSchema?: PageSchema;
    onAfterRestore?: (record: DraftRecord) => void;
    onBeforeRestore?: () => void;
  } = {},
) {
  const pageSchema = reactive<PageSchema>(
    options.initialSchema ?? createBaseSchema(),
  );
  const setPageSchema = vi.fn((next: PageSchema) => {
    pageSchema.schemas = next.schemas;
    pageSchema.methods = next.methods;
    pageSchema.canvas = next.canvas;
    pageSchema.css = next.css;
    pageSchema.reactiveRules = next.reactiveRules;
  });
  const setSelectedNode = vi.fn();
  const revokePush = vi.fn();

  const scope = effectScope();
  const api = scope.run(() =>
    useDraftPersistence({
      beforeUnloadGuard: () => options.beforeUnloadGuard,
      draftKey: () => options.draftKey,
      draftMode: () => options.draftMode,
      draftStorage: () => options.draftStorage,
      getPreviewSessionId: options.getPreviewSessionId,
      onAfterRestore: options.onAfterRestore,
      onBeforeRestore: options.onBeforeRestore,
      pageManager: {
        pageSchema,
        setPageSchema,
      },
      pageSchema,
      revoke: {
        push: revokePush,
      },
      setSelectedNode,
    }),
  );
  if (!api) {
    throw new Error('useDraftPersistence returned undefined in test scope');
  }

  return {
    api,
    pageSchema,
    revokePush,
    scope,
    setPageSchema,
    setSelectedNode,
  };
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
}

beforeEach(() => {
  vi.stubGlobal('localStorage', createMemoryStorage());
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-06-15T10:20:30.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('createLocalStorageDraftAdapter', () => {
  it('saves and loads drafts under aigen-designer:draft:* without colliding with preview keys', () => {
    const adapter = createLocalStorageDraftAdapter();
    window.localStorage.setItem('aigen-designer:preview:abc', '{"x":1}');

    const schema = createBaseSchema('标题');
    const record: DraftRecord = {
      baseSchemaHash: computeSchemaHash(createBaseSchema()),
      previewSessionId: 'sess_123',
      schema,
      updatedAt: Date.now(),
      version: 1,
    };

    expect(adapter.save('basic', record)).toBe(true);

    const expectedKey = buildDraftStorageKey('basic');
    expect(expectedKey).toBe(`${DRAFT_STORAGE_PREFIX}basic`);
    expect(window.localStorage.getItem(expectedKey)).not.toBeNull();
    expect(window.localStorage.getItem('aigen-designer:preview:abc')).toBe(
      '{"x":1}',
    );

    const loaded = adapter.load('basic');
    expect(loaded).toEqual(record);

    // Avoid double-prefixing when key already contains prefix
    expect(buildDraftStorageKey(`${DRAFT_STORAGE_PREFIX}/basic`)).toBe(
      `${DRAFT_STORAGE_PREFIX}/basic`,
    );
  });

  it('expires drafts older than 7-day TTL and clears corrupt JSON', () => {
    const adapter = createLocalStorageDraftAdapter();
    const expiredKey = buildDraftStorageKey('expired');
    const corruptKey = buildDraftStorageKey('corrupt');
    const invalidVersionKey = buildDraftStorageKey('bad-version');

    const expiredRecord: DraftRecord = {
      baseSchemaHash: '00000000',
      schema: createBaseSchema('旧草稿'),
      updatedAt: Date.now() - DRAFT_TTL_MS - 1000,
      version: 1,
    };
    window.localStorage.setItem(expiredKey, JSON.stringify(expiredRecord));
    window.localStorage.setItem(corruptKey, '{not-json');
    window.localStorage.setItem(
      invalidVersionKey,
      JSON.stringify({ ...expiredRecord, updatedAt: Date.now(), version: 2 }),
    );

    expect(adapter.load('expired')).toBeNull();
    expect(window.localStorage.getItem(expiredKey)).toBeNull();

    expect(adapter.load('corrupt')).toBeNull();
    expect(window.localStorage.getItem(corruptKey)).toBeNull();

    expect(adapter.load('bad-version')).toBeNull();
    expect(window.localStorage.getItem(invalidVersionKey)).toBeNull();
  });

  it('caps stored drafts at 10 entries by pruning the oldest drafts', () => {
    const adapter = createLocalStorageDraftAdapter();
    const baseTime = Date.now();

    for (let i = 0; i < MAX_DRAFT_ENTRIES + 3; i++) {
      adapter.save(`page-${i}`, {
        baseSchemaHash: '00000000',
        schema: createBaseSchema(`节点${i}`),
        updatedAt: baseTime + i * 1000,
        version: 1,
      });
    }

    const draftKeys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k?.startsWith(DRAFT_STORAGE_PREFIX)) {
        draftKeys.push(k);
      }
    }

    expect(draftKeys.length).toBe(MAX_DRAFT_ENTRIES);
    expect(adapter.load('page-0')).toBeNull();
    expect(adapter.load('page-1')).toBeNull();
    expect(adapter.load('page-2')).toBeNull();
    expect(adapter.load(`page-${MAX_DRAFT_ENTRIES + 2}`)).not.toBeNull();
  });

  it('evicts oldest drafts on QuotaExceededError and retries save', () => {
    const store = new Map<string, string>();
    let quotaTriggered = false;

    const fakeStorage = {
      clear: () => store.clear(),
      getItem: (key: string) => store.get(key) ?? null,
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      get length() {
        return store.size;
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      setItem: (key: string, value: string) => {
        if (key === buildDraftStorageKey('new-draft') && !quotaTriggered) {
          quotaTriggered = true;
          const err = new Error('Quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        }
        if (
          key === buildDraftStorageKey('new-draft') &&
          store.has(buildDraftStorageKey('oldest'))
        ) {
          const err = new Error('Quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        }
        store.set(key, value);
      },
    } as Storage;

    const adapter = createLocalStorageDraftAdapter({ storage: fakeStorage });
    const now = Date.now();

    adapter.save('oldest', {
      baseSchemaHash: '00000000',
      schema: createBaseSchema('最旧'),
      updatedAt: now - 5000,
      version: 1,
    });
    adapter.save('newer', {
      baseSchemaHash: '00000000',
      schema: createBaseSchema('较新'),
      updatedAt: now - 1000,
      version: 1,
    });

    const saved = adapter.save('new-draft', {
      baseSchemaHash: '00000000',
      schema: createBaseSchema('当前'),
      updatedAt: now,
      version: 1,
    });

    expect(saved).toBe(true);
    expect(store.has(buildDraftStorageKey('oldest'))).toBe(false);
    expect(store.has(buildDraftStorageKey('newer'))).toBe(true);
    expect(store.has(buildDraftStorageKey('new-draft'))).toBe(true);
  });
});

describe('useDraftPersistence', () => {
  it('stays completely disabled when neither draftKey nor draftStorage is provided', () => {
    const { api, pageSchema, scope } = createHarness();

    expect(api.enabled.value).toBe(false);
    expect(api.pendingDraft.value).toBeNull();
    expect(api.hasDirtyChanges.value).toBe(false);

    pageSchema.schemas[0].children = [
      { id: 'n1', label: '输入框', props: {}, type: 'input' },
    ];
    api.scheduleSave();
    vi.advanceTimersByTime(DRAFT_SAVE_DEBOUNCE_MS + 100);
    expect(api.flushSave()).toBe(false);
    expect(window.localStorage.length).toBe(0);

    scope.stop();
  });

  it('save/load round-trip persists only schema snapshot + metadata + previewSessionId', () => {
    const { api, pageSchema, scope } = createHarness({
      draftKey: 'basic-roundtrip',
      getPreviewSessionId: () => 'preview_999',
    });

    pageSchema.schemas[0].children = [
      { id: 'btn_1', label: '提交按钮', props: {}, type: 'button' },
    ];
    api.scheduleSave();
    expect(api.hasDirtyChanges.value).toBe(true);

    // Before debounce finishes, nothing written yet
    expect(
      window.localStorage.getItem(buildDraftStorageKey('basic-roundtrip')),
    ).toBeNull();

    vi.advanceTimersByTime(DRAFT_SAVE_DEBOUNCE_MS + 10);

    const raw = window.localStorage.getItem(
      buildDraftStorageKey('basic-roundtrip'),
    );
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw ?? '{}') as Record<string, unknown>;
    expect(parsed.version).toBe(1);
    expect(parsed.previewSessionId).toBe('preview_999');
    expect(typeof parsed.baseSchemaHash).toBe('string');
    expect(typeof parsed.updatedAt).toBe('number');
    // Never persist revoke diff chains
    expect(parsed).not.toHaveProperty('recordList');
    expect(parsed).not.toHaveProperty('undoList');
    expect(parsed).not.toHaveProperty('currentRecord');
    expect(parsed).not.toHaveProperty('revoke');

    scope.stop();
  });

  it('detects pendingDraft in prompt mode when stored schema differs from default and restores with revoke.push', () => {
    const adapter = createLocalStorageDraftAdapter();
    const draftSchema = createBaseSchema('恢复的输入框');
    adapter.save('prompt-case', {
      baseSchemaHash: computeSchemaHash(createBaseSchema()),
      previewSessionId: 'sess_restore',
      schema: draftSchema,
      updatedAt: Date.now() - 2000,
      version: 1,
    });

    const onBeforeRestore = vi.fn();
    const onAfterRestore = vi.fn();
    const { api, revokePush, scope, setPageSchema, setSelectedNode } =
      createHarness({
        draftKey: 'prompt-case',
        onAfterRestore,
        onBeforeRestore,
      });

    expect(api.pendingDraft.value).not.toBeNull();
    expect(api.pendingDraft.value?.schema).toEqual(draftSchema);
    expect(setPageSchema).not.toHaveBeenCalled();

    const restored = api.restoreDraft();
    expect(restored).toBe(true);
    expect(onBeforeRestore).toHaveBeenCalledTimes(1);
    expect(setPageSchema).toHaveBeenCalledTimes(1);
    expect(setSelectedNode).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'root' }),
    );
    expect(revokePush).toHaveBeenCalledWith('恢复草稿', true);
    expect(onAfterRestore).toHaveBeenCalledWith(
      expect.objectContaining({ previewSessionId: 'sess_restore' }),
    );
    expect(api.pendingDraft.value).toBeNull();
    // 恢复后尚未手动保存，仍保持脏状态以受 beforeunload 保护（R2-01）
    expect(api.hasDirtyChanges.value).toBe(true);
    // 落盘 restored: true 检查点：无改动刷新时静默续接且不重复弹横幅（N4 + R2-01）
    const persisted = adapter.load('prompt-case');
    expect(persisted?.restored).toBe(true);

    scope.stop();

    const refreshed = createHarness({ draftKey: 'prompt-case' });
    expect(refreshed.api.pendingDraft.value).toBeNull();
    expect(refreshed.setPageSchema).toHaveBeenCalledTimes(1);
    expect(refreshed.pageSchema.schemas[0]?.children?.[0]?.label).toBe(
      '恢复的输入框',
    );
    expect(refreshed.api.hasDirtyChanges.value).toBe(true);

    // 用户显式手动保存后才真正清理草稿并归零脏状态
    refreshed.api.markClean();
    expect(refreshed.api.hasDirtyChanges.value).toBe(false);
    expect(adapter.load('prompt-case')).toBeNull();
    refreshed.scope.stop();
  });

  it('ignores and clears stored draft when it matches the default schema', () => {
    const adapter = createLocalStorageDraftAdapter();
    const defaultSchema = createBaseSchema();
    adapter.save('identical-case', {
      baseSchemaHash: computeSchemaHash(defaultSchema),
      schema: defaultSchema,
      updatedAt: Date.now(),
      version: 1,
    });

    const { api, scope } = createHarness({
      draftKey: 'identical-case',
      initialSchema: defaultSchema,
    });

    expect(api.pendingDraft.value).toBeNull();
    expect(adapter.load('identical-case')).toBeNull();

    scope.stop();
  });

  it('auto-restores draft in silent mode without showing pendingDraft banner', () => {
    const adapter = createLocalStorageDraftAdapter();
    const draftSchema = createBaseSchema('静默恢复');
    adapter.save('silent-case', {
      baseSchemaHash: computeSchemaHash(createBaseSchema()),
      schema: draftSchema,
      updatedAt: Date.now(),
      version: 1,
    });

    const { api, revokePush, scope, setPageSchema, setSelectedNode } =
      createHarness({
        draftKey: 'silent-case',
        draftMode: 'silent',
      });

    expect(api.pendingDraft.value).toBeNull();
    expect(setPageSchema).toHaveBeenCalledTimes(1);
    expect(setSelectedNode).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'root' }),
    );
    expect(revokePush).toHaveBeenCalledWith('恢复草稿', true);

    scope.stop();
  });

  it('discardDraft clears storage and resets pendingDraft & dirty state', () => {
    const adapter = createLocalStorageDraftAdapter();
    adapter.save('discard-case', {
      baseSchemaHash: computeSchemaHash(createBaseSchema()),
      schema: createBaseSchema('待丢弃'),
      updatedAt: Date.now(),
      version: 1,
    });

    const { api, scope, setPageSchema } = createHarness({
      draftKey: 'discard-case',
    });

    expect(api.pendingDraft.value).not.toBeNull();
    api.discardDraft();

    expect(api.pendingDraft.value).toBeNull();
    expect(api.hasDirtyChanges.value).toBe(false);
    expect(adapter.load('discard-case')).toBeNull();
    expect(setPageSchema).not.toHaveBeenCalled();

    scope.stop();
  });

  it('flushes synchronously on pagehide/visibilitychange and suppresses beforeunload after markClean', () => {
    const { api, pageSchema, scope } = createHarness({
      draftKey: 'lifecycle-case',
    });

    pageSchema.schemas[0].children = [
      { id: 'field_1', label: '姓名', props: {}, type: 'input' },
    ];
    api.scheduleSave();

    // Flush synchronously via pagehide before debounce completes
    window.dispatchEvent(new Event('pagehide'));
    expect(
      window.localStorage.getItem(buildDraftStorageKey('lifecycle-case')),
    ).not.toBeNull();

    // Also flush via visibilitychange -> hidden
    pageSchema.schemas[0].children = [
      { id: 'field_1', label: '姓名2', props: {}, type: 'input' },
    ];
    api.scheduleSave();
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    const storedAfterHide = JSON.parse(
      window.localStorage.getItem(buildDraftStorageKey('lifecycle-case')) ??
        '{}',
    ) as DraftRecord;
    expect(storedAfterHide.schema.schemas[0].children?.[0].label).toBe('姓名2');

    // Dirty beforeunload triggers preventDefault
    const dirtyEvent = new Event('beforeunload', {
      cancelable: true,
    }) as BeforeUnloadEvent;
    window.dispatchEvent(dirtyEvent);
    expect(dirtyEvent.defaultPrevented).toBe(true);

    // After markClean, draft is cleared and beforeunload is suppressed
    api.markClean();
    expect(api.hasDirtyChanges.value).toBe(false);
    expect(
      window.localStorage.getItem(buildDraftStorageKey('lifecycle-case')),
    ).toBeNull();

    const cleanEvent = new Event('beforeunload', {
      cancelable: true,
    }) as BeforeUnloadEvent;
    window.dispatchEvent(cleanEvent);
    expect(cleanEvent.defaultPrevented).toBe(false);

    scope.stop();
  });

  it('respects beforeUnloadGuard: false and surfaces storageWarning on save failure', () => {
    const failingAdapter: DraftStorageAdapter = {
      clear: vi.fn(),
      load: vi.fn(() => null),
      save: vi.fn(() => false),
    };

    const { api, pageSchema, scope } = createHarness({
      beforeUnloadGuard: false,
      draftKey: 'guard-off',
      draftStorage: failingAdapter,
    });

    pageSchema.schemas[0].children = [
      { id: 'x1', label: '测试', props: {}, type: 'input' },
    ];
    api.scheduleSave();
    expect(api.flushSave()).toBe(false);
    expect(api.storageWarning.value).toBeTruthy();

    const event = new Event('beforeunload', {
      cancelable: true,
    }) as BeforeUnloadEvent;
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);

    api.dismissWarning();
    expect(api.storageWarning.value).toBeNull();

    scope.stop();
  });

  it('formats draft timestamp as HH:mm:ss', () => {
    const dt = new Date(2026, 5, 15, 9, 5, 3);
    expect(formatDraftTime(dt.getTime())).toBe('09:05:03');
  });
});
