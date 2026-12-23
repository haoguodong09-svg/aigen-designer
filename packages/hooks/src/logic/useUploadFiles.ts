export interface UploadFileLike {
  [key: string]: any;
  name?: string;
  response?: any;
  status?: string;
  thumbUrl?: string;
  uid?: number | string;
  url?: string;
}

export type UploadModelValue = null | string | undefined | UploadFileLike[];

export interface NormalizeUploadOptions {
  /** 条目未显式指定 status 时的默认状态（antd 为 'done'，element-plus 为 'success'） */
  defaultStatus?: string;
  /** 从 URL 解析文件名 */
  getName?: (url: string) => string;
  /** 生成唯一 uid */
  makeUid?: (index: number) => number | string;
}

let fallbackUidSeq = 1;

function defaultGetName(url: string): string {
  const clean = url.split('?')[0]?.split('#')[0] ?? url;
  const parts = clean.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? url;
}

function defaultMakeUid(index: number): string {
  return `upload-${Date.now()}-${index}-${fallbackUidSeq++}`;
}

function normalizeArrayEntries(
  items: UploadFileLike[],
  defaultStatus: string,
  getName: (url: string) => string,
  makeUid: (index: number) => number | string,
): UploadFileLike[] {
  return items
    .filter(
      (item): item is UploadFileLike =>
        Boolean(item) && typeof item === 'object',
    )
    .map((item, index) => ({
      ...item,
      name: item.name ?? (item.url ? getName(item.url) : ''),
      status: item.status ?? defaultStatus,
      uid: item.uid ?? makeUid(index),
      ...(item.url === undefined ? {} : { url: item.url }),
    }));
}

/**
 * 统一标准化上传组件的 modelValue（支持逗号分隔 URL 字符串或文件对象数组）。
 * - string: 拆分为 `{ uid, name, status: defaultStatus, url }`
 * - Array: 保留 `{ uid, name, status: item.status ?? defaultStatus, url, ... }`，不调用 `.split(',')`，也不把缺 url 的 done 条目改写为 error
 * - null | undefined | '': 若 fallbackFileList 非空则回退使用，否则返回 []
 */
export function normalizeUploadModelValue(
  modelValue: UploadModelValue,
  fallbackFileList?: null | UploadFileLike[],
  options: NormalizeUploadOptions = {},
): UploadFileLike[] {
  const defaultStatus = options.defaultStatus ?? 'done';
  const getName = options.getName ?? defaultGetName;
  const makeUid = options.makeUid ?? defaultMakeUid;

  if (Array.isArray(modelValue)) {
    return normalizeArrayEntries(modelValue, defaultStatus, getName, makeUid);
  }

  if (typeof modelValue === 'string') {
    const trimmed = modelValue.trim();
    if (trimmed.length > 0) {
      return trimmed
        .split(',')
        .map((segment) => segment.trim())
        .filter(Boolean)
        .map((url, index) => ({
          name: getName(url),
          status: defaultStatus,
          uid: makeUid(index),
          url,
        }));
    }
  }

  if (Array.isArray(fallbackFileList) && fallbackFileList.length > 0) {
    return normalizeArrayEntries(
      fallbackFileList,
      defaultStatus,
      getName,
      makeUid,
    );
  }

  return [];
}
