const DEFAULT_TOOL_OUTPUT_MAX_CHARS = 12_000;
const MIN_TOOL_OUTPUT_MAX_CHARS = 3000;
const MAX_TOOL_OUTPUT_MAX_CHARS = 24_000;

/**
 * 按模型上下文窗口自适应计算单条工具输出截断上限：
 * - 4K 小窗口 -> 3,000
 * - 8K 窗口 -> 4,500
 * - 16K 窗口 -> 7,000
 * - 128K 云端默认 -> 12,000
 * - 1M 超大窗口 -> 24,000
 */
export function resolveToolOutputMaxChars(contextWindow?: number): number {
  if (!contextWindow || !Number.isFinite(contextWindow) || contextWindow <= 0) {
    return DEFAULT_TOOL_OUTPUT_MAX_CHARS;
  }
  const w = Math.floor(contextWindow);
  if (w <= 8192) {
    return Math.max(MIN_TOOL_OUTPUT_MAX_CHARS, Math.round((w / 8192) * 4500));
  }
  if (w <= 16_384) {
    return Math.round(4500 + ((w - 8192) / 8192) * 2500);
  }
  if (w <= 128_000) {
    return Math.round(7000 + ((w - 16_384) / (128_000 - 16_384)) * 5000);
  }
  return Math.min(
    MAX_TOOL_OUTPUT_MAX_CHARS,
    Math.round(12_000 + ((w - 128_000) / (1_000_000 - 128_000)) * 12_000),
  );
}

/**
 * 按 Unicode 码点安全切分字符串，避免截断 emoji 代理对导致乱码
 */
export function sliceByCodePoints(
  text: string,
  start: number,
  end?: number,
): string {
  if (!text) return '';
  const codePoints = Array.from(text);
  return codePoints.slice(start, end).join('');
}

function isValidJsonText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const first = trimmed[0];
  if (first !== '{' && first !== '[') return false;
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
}

export interface TruncateToolOutputOptions {
  /** 是否检测合法 JSON 并输出 JSON 专用截断标记（默认 true） */
  jsonAware?: boolean;
}

export interface TruncateToolOutputResult {
  omittedChars?: number;
  text: string;
  truncated: boolean;
}

/**
 * 截断过大的工具输出（按 Unicode 码点保留头 65% + 尾 25% + 截断摘要），
 * 防止单次工具调用撑爆上下文窗口且绝不破坏 emoji 代理对。
 */
export function truncateToolOutput(
  text: string,
  maxChars = DEFAULT_TOOL_OUTPUT_MAX_CHARS,
  options: TruncateToolOutputOptions = {},
): TruncateToolOutputResult {
  if (!text) {
    return { text, truncated: false };
  }
  const safeMax = Math.max(20, Math.floor(maxChars));
  if (text.length <= safeMax) {
    return { text, truncated: false };
  }
  const codePoints = Array.from(text);
  if (codePoints.length <= safeMax) {
    return { text, truncated: false };
  }

  const headSize = Math.floor(safeMax * 0.65);
  const tailSize = Math.floor(safeMax * 0.25);
  const omitted = codePoints.length - headSize - tailSize;
  const jsonAware = options.jsonAware !== false;
  const isJson = jsonAware && isValidJsonText(text);
  const notice = isJson
    ? `\n\n... [JSON 已截断，省略 ${omitted} 字符；如需查看局部细节请缩小查询范围或指定节点 ID] ...\n\n`
    : `\n\n... [输出已截断，省略 ${omitted} 字符；如需查看局部细节请缩小查询范围或指定节点 ID] ...\n\n`;
  const head = codePoints.slice(0, headSize).join('');
  const tail =
    tailSize > 0 ? codePoints.slice(codePoints.length - tailSize).join('') : '';
  return {
    omittedChars: omitted,
    text: `${head}${notice}${tail}`,
    truncated: true,
  };
}

interface SpillEntry {
  bytes: number;
  codePoints: string[];
  toolName: string;
}

export interface ToolOutputSpillStoreOptions {
  /** 总内存字节上限（默认 512KB） */
  maxBytes?: number;
  /** 最大缓存条目数（默认 30） */
  maxEntries?: number;
}

export interface ToolOutputSpillReadResult {
  found: boolean;
  hasMore: boolean;
  slice: string;
  toolName?: string;
  totalChars: number;
}

function estimateUtf8Bytes(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; ) {
    const code = text.codePointAt(i) ?? 0;
    if (code <= 127) {
      bytes += 1;
      i += 1;
    } else if (code <= 2047) {
      bytes += 2;
      i += 1;
    } else if (code <= 65_535) {
      bytes += 3;
      i += 1;
    } else {
      bytes += 4;
      i += 2;
    }
  }
  return bytes;
}

/**
 * 会话内轻量 LRU 工具输出溢出存储（纯内存，供长输出截断后按需回读局部片段）
 */
export class ToolOutputSpillStore {
  get size(): number {
    return this.entries.size;
  }
  get totalBytes(): number {
    return this.usedBytes;
  }
  private readonly entries = new Map<string, SpillEntry>();
  private readonly maxBytes: number;
  private readonly maxEntries: number;

  private seq = 0;

  private usedBytes = 0;

  constructor(options: ToolOutputSpillStoreOptions = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? 30);
    this.maxBytes = Math.max(1024, options.maxBytes ?? 512 * 1024);
  }

  clear(): void {
    this.entries.clear();
    this.usedBytes = 0;
  }

  read(id: string, offset = 0, length = 8000): ToolOutputSpillReadResult {
    const entry = this.entries.get(id);
    if (!entry) {
      return { found: false, hasMore: false, slice: '', totalChars: 0 };
    }
    // LRU 提升到最近使用
    this.entries.delete(id);
    this.entries.set(id, entry);

    const safeOffset = Math.max(0, Math.floor(offset));
    const safeLength = Math.max(1, Math.floor(length));
    const totalChars = entry.codePoints.length;
    if (safeOffset >= totalChars) {
      return {
        found: true,
        hasMore: false,
        slice: '',
        toolName: entry.toolName,
        totalChars,
      };
    }
    const end = Math.min(totalChars, safeOffset + safeLength);
    return {
      found: true,
      hasMore: end < totalChars,
      slice: entry.codePoints.slice(safeOffset, end).join(''),
      toolName: entry.toolName,
      totalChars,
    };
  }

  save(toolName: string, content: string): string {
    const safeName = (toolName || 'tool').replaceAll(/[^\w-]/g, '_');
    const id = `spill_${++this.seq}_${safeName}`;
    let stored = content;
    let bytes = estimateUtf8Bytes(stored);
    let codePoints = Array.from(stored);

    // 若单条内容超过总容量上限，按 Unicode 码点裁剪到可容纳范围
    if (bytes > this.maxBytes) {
      const approxKeep = Math.max(
        1,
        Math.floor((codePoints.length * this.maxBytes) / bytes),
      );
      codePoints = codePoints.slice(0, approxKeep);
      stored = codePoints.join('');
      bytes = estimateUtf8Bytes(stored);
      while (bytes > this.maxBytes && codePoints.length > 0) {
        codePoints.pop();
        stored = codePoints.join('');
        bytes = estimateUtf8Bytes(stored);
      }
    }

    while (
      this.entries.size >= this.maxEntries ||
      (this.usedBytes + bytes > this.maxBytes && this.entries.size > 0)
    ) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (oldest) {
        this.usedBytes -= oldest.bytes;
      }
    }

    this.entries.set(id, { bytes, codePoints, toolName });
    this.usedBytes += bytes;
    return id;
  }
}
