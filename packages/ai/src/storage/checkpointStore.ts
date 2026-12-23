import type { PageSchema } from '@aigen-designer/types';

export interface PersistedCheckpoint {
  conversationId: string;
  createdAt: number;
  id: string;
  label: string;
  schema: PageSchema;
}

export interface CheckpointStoreOptions {
  dbName?: string;
  maxGlobal?: number;
  maxPerConversation?: number;
  useMemoryOnly?: boolean;
}

interface StoredCheckpointRecord extends PersistedCheckpoint {
  lastAccessedAt: number;
  seq: number;
}

const DEFAULT_DB_NAME = 'aigen-ai-checkpoints-v1';
const STORE_NAME = 'checkpoints';
const CONVERSATION_INDEX = 'conversationId';
const DEFAULT_MAX_PER_CONVERSATION = 10;
const DEFAULT_MAX_GLOBAL = 30;
const DB_VERSION = 1;

function cloneSchema(schema: PageSchema): PageSchema {
  try {
    return structuredClone(schema);
  } catch {
    // eslint-disable-next-line unicorn/prefer-structured-clone -- fallback for Vue Proxy / non-cloneable fields
    return JSON.parse(JSON.stringify(schema)) as PageSchema;
  }
}

function toPublicCheckpoint(
  record: StoredCheckpointRecord,
): PersistedCheckpoint {
  return {
    conversationId: record.conversationId,
    createdAt: record.createdAt,
    id: record.id,
    label: record.label,
    schema: cloneSchema(record.schema),
  };
}

function sortOldestFirst(
  records: StoredCheckpointRecord[],
): StoredCheckpointRecord[] {
  return [...records].sort((a, b) => {
    const timeDiff =
      (a.lastAccessedAt ?? a.createdAt) - (b.lastAccessedAt ?? b.createdAt);
    if (timeDiff !== 0) return timeDiff;
    return (a.seq ?? 0) - (b.seq ?? 0);
  });
}

function sortNewestFirst(
  records: StoredCheckpointRecord[],
): StoredCheckpointRecord[] {
  return [...records].sort((a, b) => {
    const timeDiff = b.createdAt - a.createdAt;
    if (timeDiff !== 0) return timeDiff;
    return (b.seq ?? 0) - (a.seq ?? 0);
  });
}

function idbRequestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () =>
      reject(request.error ?? new Error('IndexedDB request failed')),
    );
  });
}

function waitForTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.addEventListener('complete', () => resolve());
    tx.addEventListener('error', () =>
      reject(tx.error ?? new Error('IndexedDB transaction failed')),
    );
    tx.addEventListener('abort', () =>
      reject(tx.error ?? new Error('IndexedDB transaction aborted')),
    );
  });
}

/**
 * 持久化检查点环形缓冲区存储：
 * - 优先使用 IndexedDB（库名 `aigen-ai-checkpoints-v1`，表 `checkpoints`，索引 `conversationId`）
 * - 每会话上限默认 10 条，全局上限默认 30 条，超限按 LRU 自动淘汰
 * - 在 SSR / Node / 隐私模式或 IndexedDB 不可用时无缝降级至内存 Map
 */
export class CheckpointStore {
  private readonly dbName: string;
  private dbPromise: null | Promise<IDBDatabase | null> = null;
  private fallbackToMemory: boolean;
  private readonly maxGlobal: number;
  private readonly maxPerConversation: number;
  private readonly memory = new Map<string, StoredCheckpointRecord>();
  private seqCounter = 0;

  constructor(options: CheckpointStoreOptions = {}) {
    this.dbName = options.dbName ?? DEFAULT_DB_NAME;
    this.maxPerConversation = Math.max(
      1,
      Math.floor(options.maxPerConversation ?? DEFAULT_MAX_PER_CONVERSATION),
    );
    this.maxGlobal = Math.max(
      this.maxPerConversation,
      Math.floor(options.maxGlobal ?? DEFAULT_MAX_GLOBAL),
    );
    this.fallbackToMemory =
      options.useMemoryOnly === true || typeof indexedDB === 'undefined';
  }

  async clear(): Promise<void> {
    const db = await this.openDb();
    if (!db) {
      this.memory.clear();
      return;
    }
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      await waitForTransaction(tx);
    } catch {
      this.switchToMemory();
      this.memory.clear();
    }
  }

  async deleteByConversation(conversationId: string): Promise<void> {
    const db = await this.openDb();
    if (!db) {
      for (const [id, record] of this.memory.entries()) {
        if (record.conversationId === conversationId) {
          this.memory.delete(id);
        }
      }
      return;
    }
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index(CONVERSATION_INDEX);
      const keys = await idbRequestToPromise(index.getAllKeys(conversationId));
      for (const key of keys) {
        store.delete(key);
      }
      await waitForTransaction(tx);
    } catch {
      this.switchToMemory();
      for (const [id, record] of this.memory.entries()) {
        if (record.conversationId === conversationId) {
          this.memory.delete(id);
        }
      }
    }
  }

  async get(id: string): Promise<null | PersistedCheckpoint> {
    const db = await this.openDb();
    if (!db) {
      const record = this.memory.get(id);
      if (!record) return null;
      record.lastAccessedAt = Math.max(Date.now(), record.lastAccessedAt);
      record.seq = this.nextSeq();
      return toPublicCheckpoint(record);
    }
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record = (await idbRequestToPromise(store.get(id))) as
        | StoredCheckpointRecord
        | undefined;
      if (!record) {
        await waitForTransaction(tx);
        return null;
      }
      record.lastAccessedAt = Math.max(Date.now(), record.lastAccessedAt ?? 0);
      record.seq = this.nextSeq();
      store.put(record);
      await waitForTransaction(tx);
      return toPublicCheckpoint(record);
    } catch {
      this.switchToMemory();
      const record = this.memory.get(id);
      if (!record) return null;
      record.lastAccessedAt = Math.max(Date.now(), record.lastAccessedAt);
      record.seq = this.nextSeq();
      return toPublicCheckpoint(record);
    }
  }

  async has(id: string): Promise<boolean> {
    const db = await this.openDb();
    if (!db) {
      return this.memory.has(id);
    }
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const count = await idbRequestToPromise(
        tx.objectStore(STORE_NAME).count(id),
      );
      await waitForTransaction(tx);
      return count > 0;
    } catch {
      this.switchToMemory();
      return this.memory.has(id);
    }
  }

  async listByConversation(
    conversationId: string,
  ): Promise<PersistedCheckpoint[]> {
    const db = await this.openDb();
    if (!db) {
      const matched = Array.from(this.memory.values()).filter(
        (r) => r.conversationId === conversationId,
      );
      return sortNewestFirst(matched).map((r) => toPublicCheckpoint(r));
    }
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const index = tx.objectStore(STORE_NAME).index(CONVERSATION_INDEX);
      const records = (await idbRequestToPromise(
        index.getAll(conversationId),
      )) as StoredCheckpointRecord[];
      await waitForTransaction(tx);
      return sortNewestFirst(records).map((r) => toPublicCheckpoint(r));
    } catch {
      this.switchToMemory();
      const matched = Array.from(this.memory.values()).filter(
        (r) => r.conversationId === conversationId,
      );
      return sortNewestFirst(matched).map((r) => toPublicCheckpoint(r));
    }
  }

  async save(ckpt: PersistedCheckpoint): Promise<void> {
    if (!ckpt.id) return;
    const record: StoredCheckpointRecord = {
      conversationId: ckpt.conversationId,
      createdAt: ckpt.createdAt,
      id: ckpt.id,
      label: ckpt.label,
      lastAccessedAt: Math.max(Date.now(), ckpt.createdAt),
      schema: cloneSchema(ckpt.schema),
      seq: this.nextSeq(),
    };

    const db = await this.openDb();
    if (!db) {
      this.saveToMemory(record);
      return;
    }
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);

      const index = store.index(CONVERSATION_INDEX);
      const convRecords = (await idbRequestToPromise(
        index.getAll(record.conversationId),
      )) as StoredCheckpointRecord[];
      if (convRecords.length > this.maxPerConversation) {
        const overflow = convRecords.length - this.maxPerConversation;
        for (const victim of sortOldestFirst(convRecords).slice(0, overflow)) {
          store.delete(victim.id);
        }
      }

      const allRecords = (await idbRequestToPromise(
        store.getAll(),
      )) as StoredCheckpointRecord[];
      if (allRecords.length > this.maxGlobal) {
        const overflow = allRecords.length - this.maxGlobal;
        for (const victim of sortOldestFirst(allRecords).slice(0, overflow)) {
          store.delete(victim.id);
        }
      }

      await waitForTransaction(tx);
    } catch {
      this.switchToMemory();
      this.saveToMemory(record);
    }
  }

  private nextSeq(): number {
    this.seqCounter += 1;
    return this.seqCounter;
  }

  private async openDb(): Promise<IDBDatabase | null> {
    if (this.fallbackToMemory || typeof indexedDB === 'undefined') {
      this.fallbackToMemory = true;
      return null;
    }
    if (!this.dbPromise) {
      this.dbPromise = new Promise<IDBDatabase | null>((resolve) => {
        try {
          const request = indexedDB.open(this.dbName, DB_VERSION);
          request.addEventListener('upgradeneeded', () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
              const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
              store.createIndex(CONVERSATION_INDEX, CONVERSATION_INDEX, {
                unique: false,
              });
            }
          });
          request.addEventListener('success', () => {
            resolve(request.result);
          });
          request.addEventListener('error', () => {
            this.fallbackToMemory = true;
            resolve(null);
          });
          request.addEventListener('blocked', () => {
            this.fallbackToMemory = true;
            resolve(null);
          });
        } catch {
          this.fallbackToMemory = true;
          resolve(null);
        }
      });
    }
    return await this.dbPromise;
  }

  private saveToMemory(record: StoredCheckpointRecord): void {
    this.memory.set(record.id, record);

    const convRecords = Array.from(this.memory.values()).filter(
      (r) => r.conversationId === record.conversationId,
    );
    if (convRecords.length > this.maxPerConversation) {
      const overflow = convRecords.length - this.maxPerConversation;
      for (const victim of sortOldestFirst(convRecords).slice(0, overflow)) {
        this.memory.delete(victim.id);
      }
    }

    if (this.memory.size > this.maxGlobal) {
      const allRecords = Array.from(this.memory.values());
      const overflow = allRecords.length - this.maxGlobal;
      for (const victim of sortOldestFirst(allRecords).slice(0, overflow)) {
        this.memory.delete(victim.id);
      }
    }
  }

  private switchToMemory(): void {
    this.fallbackToMemory = true;
    this.dbPromise = null;
  }
}

export const defaultCheckpointStore = new CheckpointStore();
