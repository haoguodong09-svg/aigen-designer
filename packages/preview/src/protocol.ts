import type { PageSchema } from '@aigen-designer/types';

import type { PreviewViewport } from './helper';

import { deepToRaw } from '@aigen-designer/utils';

export const PREVIEW_STORAGE_PREFIX = 'aigen-designer:preview:';
export const PREVIEW_CHANNEL_NAME = 'aigen-designer:preview-channel';
export const PREVIEW_SESSION_QUERY_KEY = 'session';
export const PREVIEW_THEME_QUERY_KEY = 'theme';

/** 快照过期时间：24 小时 */
const PREVIEW_TTL_MS = 24 * 60 * 60 * 1000;
/** 保留的最大快照条目数，防止 localStorage 无限膨胀 */
const MAX_STORED_SESSIONS = 12;

export interface PreviewPayload {
  canvasMode?: PreviewViewport;
  canvasPadding?: number | string;
  hideConfirm?: boolean;
  schema: PageSchema;
  theme?: 'dark' | 'light';
  title?: string;
  updatedAt: number;
}

export interface PreviewChannelMessage {
  payload?: PreviewPayload;
  /** 已预序列化的 JSON 字符串（单次序列化透传，避免发送端 structuredClone 整树开销） */
  rawPayload?: string;
  sessionId: string;
  type: 'ping' | 'sync';
}

export interface BuildPreviewUrlOptions {
  sessionId: string;
  theme?: 'dark' | 'light';
}

/**
 * 调度空闲宏任务：将非关键清理/同步移出首屏与交互热路径，降低 4x CPU 下的主线程卡顿
 */
export function scheduleIdleTask(task: () => void, timeout = 600): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(() => task(), { timeout });
    return () => window.cancelIdleCallback(id);
  }
  const timer = window.setTimeout(task, 0);
  return () => window.clearTimeout(timer);
}

/**
 * 生成短小稳定的预览会话 ID
 */
export function createPreviewSessionId(): string {
  const randomPart = Math.random().toString(36).slice(2, 8);
  const timePart = Date.now().toString(36);
  return `${timePart}_${randomPart}`;
}

function getStorageKey(sessionId: string): string {
  return `${PREVIEW_STORAGE_PREFIX}${sessionId}`;
}

/**
 * 将带响应式代理的 PreviewPayload 单次序列化为纯 JSON 字符串，
 * 避免先 deepClone 再 JSON.stringify 的双重全树遍历开销。
 */
function serializePreviewPayload(payload: PreviewPayload): string {
  const rawPayload: PreviewPayload = {
    ...payload,
    schema: deepToRaw(payload.schema) as PageSchema,
  };
  return JSON.stringify(rawPayload);
}

function writeSerializedSnapshot(
  sessionId: string,
  serialized: string,
): boolean {
  const key = getStorageKey(sessionId);
  try {
    window.localStorage.setItem(key, serialized);
    return true;
  } catch {
    // 遭遇 QuotaExceededError 等配额异常时，立即清理过期/超额快照并重试一次
    cleanupExpiredPreviewSnapshots(sessionId);
    try {
      window.localStorage.setItem(key, serialized);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * 将预览快照持久化至 localStorage，支持新标签页首次加载及 F5 刷新恢复
 */
export function savePreviewSnapshot(
  sessionId: string,
  payload: PreviewPayload,
): boolean {
  if (typeof window === 'undefined' || !sessionId) return false;
  try {
    const serialized = serializePreviewPayload(payload);
    return writeSerializedSnapshot(sessionId, serialized);
  } catch {
    return false;
  }
}

/**
 * 从 localStorage 读取指定会话的预览快照
 */
export function readPreviewSnapshot(sessionId: string): null | PreviewPayload {
  if (typeof window === 'undefined' || !sessionId) return null;
  try {
    const raw = window.localStorage.getItem(getStorageKey(sessionId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PreviewPayload;
    if (!parsed || typeof parsed !== 'object' || !parsed.schema) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * 移除指定会话快照
 */
export function removePreviewSnapshot(sessionId: string): void {
  if (typeof window === 'undefined' || !sessionId) return;
  try {
    window.localStorage.removeItem(getStorageKey(sessionId));
  } catch {
    // 忽略受限存储环境异常
  }
}

/**
 * 清理过期或超出配额的旧预览快照（推荐在空闲宏任务中执行）
 */
export function cleanupExpiredPreviewSnapshots(
  activeSessionId?: string,
  now = Date.now(),
): number {
  if (typeof window === 'undefined') return 0;
  let removed = 0;
  try {
    // 先完整收集所有待检键名，再执行 removeItem，避免边遍历边删除导致索引前移跳漏相邻键
    const matchedKeys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith(PREVIEW_STORAGE_PREFIX)) continue;
      if (activeSessionId && key === getStorageKey(activeSessionId)) continue;
      matchedKeys.push(key);
    }

    const entries: Array<{ key: string; updatedAt: number }> = [];
    for (const key of matchedKeys) {
      const raw = window.localStorage.getItem(key);
      if (!raw) {
        window.localStorage.removeItem(key);
        removed++;
        continue;
      }
      try {
        const parsed = JSON.parse(raw) as Partial<PreviewPayload>;
        const updatedAt =
          typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0;
        if (now - updatedAt > PREVIEW_TTL_MS) {
          window.localStorage.removeItem(key);
          removed++;
        } else {
          entries.push({ key, updatedAt });
        }
      } catch {
        window.localStorage.removeItem(key);
        removed++;
      }
    }

    if (entries.length > MAX_STORED_SESSIONS) {
      entries.sort((a, b) => a.updatedAt - b.updatedAt);
      const excess = entries.length - MAX_STORED_SESSIONS;
      for (let i = 0; i < excess; i++) {
        window.localStorage.removeItem(entries[i].key);
        removed++;
      }
    }
  } catch {
    // 忽略存储只读/禁用的场景
  }
  return removed;
}

let lastPublishedTimestamp = 0;

/**
 * 生成单调递增的更新时间戳，防止同一毫秒内连续触发同步导致订阅侧误判为旧包丢弃
 */
function nextMonotonicTimestamp(candidate?: number): number {
  const base =
    typeof candidate === 'number' && candidate > 0 ? candidate : Date.now();
  const next =
    base > lastPublishedTimestamp ? base : lastPublishedTimestamp + 1;
  lastPublishedTimestamp = next;
  return next;
}

/**
 * 异步广播预览快照更新：
 * 仅执行单次 deepToRaw + JSON.stringify，将序列化字符串同时写入 localStorage 与 BroadcastChannel，
 * 避免 4x CPU 下双重序列化与 structuredClone 深层对象树复制开销。
 */
export function publishPreviewUpdate(
  sessionId: string,
  payload: PreviewPayload,
): boolean {
  if (typeof window === 'undefined' || !sessionId) return false;

  const normalizedPayload: PreviewPayload = {
    ...payload,
    updatedAt: nextMonotonicTimestamp(payload.updatedAt),
  };

  let serialized = '';
  try {
    serialized = serializePreviewPayload(normalizedPayload);
  } catch {
    return false;
  }

  const saved = writeSerializedSnapshot(sessionId, serialized);

  if (typeof BroadcastChannel !== 'undefined') {
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel(PREVIEW_CHANNEL_NAME);
      const message: PreviewChannelMessage = {
        rawPayload: serialized,
        sessionId,
        type: 'sync',
      };
      channel.postMessage(message);
    } catch {
      // BroadcastChannel 不可用时由 storage 事件兜底
    } finally {
      channel?.close();
    }
  }

  return saved;
}

/**
 * 订阅指定会话的实时预览更新（同时兼容 BroadcastChannel 与 storage 事件）
 */
export function subscribePreviewSession(
  sessionId: string,
  onUpdate: (payload: PreviewPayload) => void,
  initialUpdatedAt = 0,
): () => void {
  if (typeof window === 'undefined' || !sessionId) {
    return () => {};
  }

  let lastUpdatedAt = initialUpdatedAt;
  const emitIfFresh = (payload: null | PreviewPayload) => {
    if (!payload?.schema) return;
    if (payload.updatedAt && payload.updatedAt <= lastUpdatedAt) return;
    lastUpdatedAt = payload.updatedAt || Date.now();
    onUpdate(payload);
  };

  let channel: BroadcastChannel | null = null;
  const handleChannelMessage = (event: MessageEvent<PreviewChannelMessage>) => {
    const data = event.data;
    if (!data || data.sessionId !== sessionId || data.type !== 'sync') return;
    if (typeof data.rawPayload === 'string') {
      try {
        emitIfFresh(JSON.parse(data.rawPayload) as PreviewPayload);
      } catch {
        // 忽略损坏负载
      }
      return;
    }
    if (data.payload) {
      emitIfFresh(data.payload);
    }
  };

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(PREVIEW_CHANNEL_NAME);
      channel.addEventListener('message', handleChannelMessage);
    } catch {
      channel = null;
    }
  }

  const targetKey = getStorageKey(sessionId);
  const handleStorage = (event: StorageEvent) => {
    if (event.key !== targetKey || !event.newValue) return;
    try {
      const parsed = JSON.parse(event.newValue) as PreviewPayload;
      emitIfFresh(parsed);
    } catch {
      // 忽略损坏快照
    }
  };
  window.addEventListener('storage', handleStorage);

  return () => {
    if (channel) {
      channel.removeEventListener('message', handleChannelMessage);
      channel.close();
      channel = null;
    }
    window.removeEventListener('storage', handleStorage);
  };
}

/**
 * 构建独立预览页 URL，安全合并现有 query 与 hash（兼容 history 与 hash 路由）
 */
export function buildPreviewUrl(
  baseUrl: string,
  options: BuildPreviewUrlOptions,
): string {
  const trimmed = baseUrl.trim();
  if (!trimmed) return '';

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost';

  // 兼容 hash 路由（如 #/preview）
  const hashIndex = trimmed.indexOf('#');
  if (hashIndex !== -1) {
    const beforeHash = trimmed.slice(0, hashIndex);
    const hashPart = trimmed.slice(hashIndex + 1);
    const [hashPath, hashQuery = ''] = hashPart.split('?');
    const params = new URLSearchParams(hashQuery);
    params.set(PREVIEW_SESSION_QUERY_KEY, options.sessionId);
    if (options.theme) {
      params.set(PREVIEW_THEME_QUERY_KEY, options.theme);
    }
    return `${beforeHash}#${hashPath}?${params.toString()}`;
  }

  try {
    const isAbsolute = /^https?:\/\//i.test(trimmed);
    const url = new URL(trimmed, origin);
    url.searchParams.set(PREVIEW_SESSION_QUERY_KEY, options.sessionId);
    if (options.theme) {
      url.searchParams.set(PREVIEW_THEME_QUERY_KEY, options.theme);
    }
    return isAbsolute ? url.toString() : `${url.pathname}${url.search}`;
  } catch {
    const sep = trimmed.includes('?') ? '&' : '?';
    const themeParam = options.theme
      ? `&${PREVIEW_THEME_QUERY_KEY}=${encodeURIComponent(options.theme)}`
      : '';
    return `${trimmed}${sep}${PREVIEW_SESSION_QUERY_KEY}=${encodeURIComponent(options.sessionId)}${themeParam}`;
  }
}

/**
 * 从当前 URL（支持 search 与 hash query）提取预览会话参数
 */
export function parsePreviewLocationParams(
  locationLike?: Pick<Location, 'hash' | 'search'>,
): {
  sessionId: string;
  theme?: 'dark' | 'light';
} {
  const loc =
    locationLike ?? (typeof window === 'undefined' ? null : window.location);
  if (!loc) return { sessionId: '' };

  let params = new URLSearchParams(loc.search || '');
  if (!params.get(PREVIEW_SESSION_QUERY_KEY) && loc.hash?.includes('?')) {
    const hashQuery = loc.hash.slice(loc.hash.indexOf('?') + 1);
    params = new URLSearchParams(hashQuery);
  }

  const sessionId = params.get(PREVIEW_SESSION_QUERY_KEY) ?? '';
  const rawTheme = params.get(PREVIEW_THEME_QUERY_KEY);
  const theme =
    rawTheme === 'dark' || rawTheme === 'light' ? rawTheme : undefined;

  return { sessionId, theme };
}
