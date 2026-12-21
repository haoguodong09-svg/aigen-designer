import type { CanonicalToolCall } from '@aigen-designer/types';

/**
 * 兼容 DeepSeek / vLLM / SCNet 等网关偶发泄漏的原生工具调用标记：
 * 如 `<｜DSML｜calls>...</｜DSML｜calls>` 或双全角竖线 `<｜｜DSML｜｜ calls>...</｜｜DSML｜｜ calls>`。
 */
const DSML_OPEN_PREFIX = String.raw`<\s*[|｜]+\s*DSML\s*[|｜]+\s*`;
const DSML_BLOCK_RE = new RegExp(
  `${DSML_OPEN_PREFIX}(?:calls|function_calls)\\s*>[\\s\\S]*?(?:<\\/\\s*[|｜]+\\s*DSML\\s*[|｜]+\\s*(?:calls|function_calls)\\s*>|$)`,
  'gi',
);
const DSML_TAG_START_RE = new RegExp(DSML_OPEN_PREFIX, 'i');
const DSML_INVOKE_RE = new RegExp(
  `${DSML_OPEN_PREFIX}invoke\\s+name="([^"]+)"\\s*>([\\s\\S]*?)<\\/\\s*[|｜]+\\s*DSML\\s*[|｜]+\\s*invoke\\s*>`,
  'gi',
);
const DSML_PARAM_RE = new RegExp(
  `${DSML_OPEN_PREFIX}parameter\\s+name="([^"]+)"(?:\\s+string="(true|false)")?\\s*>([\\s\\S]*?)<\\/\\s*[|｜]+\\s*DSML\\s*[|｜]+\\s*parameter\\s*>`,
  'gi',
);

export interface LeakedMarkupResult {
  cleaned: string;
  hadMarkup: boolean;
}

/**
 * 从文本中剥离泄漏的 DSML 工具调用标记（同时兼容历史消息清洗与实时展示）。
 */
export function stripLeakedToolMarkup(raw: string): LeakedMarkupResult {
  if (!raw || !DSML_TAG_START_RE.test(raw)) {
    return { cleaned: raw, hadMarkup: false };
  }
  const stripped = raw.replaceAll(DSML_BLOCK_RE, '').trimEnd();
  return { cleaned: stripped, hadMarkup: true };
}

/**
 * 尝试将泄漏的 `<｜DSML｜calls>` 块恢复为标准工具调用结构，供 Adapter 交回 Harness 执行/校验。
 */
export function extractLeakedDsmlToolCalls(raw: string): CanonicalToolCall[] {
  if (!raw || !DSML_TAG_START_RE.test(raw)) return [];
  const calls: CanonicalToolCall[] = [];
  const invokeMatches = raw.matchAll(DSML_INVOKE_RE);
  let idx = 0;

  for (const match of invokeMatches) {
    const name = match[1].trim();
    const body = match[2];
    if (!name) continue;
    const args: Record<string, unknown> = {};
    for (const pm of body.matchAll(DSML_PARAM_RE)) {
      const key = pm[1].trim();
      const isStringAttr = pm[2];
      const rawValue = pm[3];
      if (!key) continue;
      if (isStringAttr === 'false') {
        try {
          args[key] = JSON.parse(rawValue);
        } catch {
          args[key] = rawValue;
        }
      } else {
        args[key] = rawValue;
      }
    }
    calls.push({
      arguments: JSON.stringify(args),
      id: `dsml_${Date.now()}_${idx}`,
      name,
    });
    idx += 1;
  }

  return calls;
}

/**
 * 查找可能是 `<｜DSML` 半截标签起点的下标，用于在流式阶段先扣住不提前闪烁。
 */
function findPendingDsmlPrefixIndex(buffer: string): number {
  const fullMatch = buffer.search(DSML_TAG_START_RE);
  if (fullMatch !== -1) return fullMatch;

  // 只检查末尾一小段可能尚未拼完的 `<...DSML` 片段
  const tailStart = Math.max(0, buffer.length - 16);
  const lastLt = buffer.indexOf('<', tailStart);
  if (lastLt === -1) return -1;
  const tail = buffer.slice(lastLt);
  if (/^<\s*(?:[|｜]+(?:\s*D(?:S(?:ML?)?)?)?)?$/i.test(tail)) {
    return lastLt;
  }
  return -1;
}

export interface LeakedMarkupStreamFilter {
  flush: () => { leakedToolCalls: CanonicalToolCall[]; text: string };
  push: (delta: string) => string;
}

/**
 * 有状态的流式过滤器：
 * - 正常文本实时透传，零额外延迟；
 * - 一旦检测到 DSML 标签前缀，立即扣留后续标记内容，不在界面上闪烁原始 XML；
 * - 流结束时调用 flush()，返回应展示的残留干净文本及恢复出的工具调用。
 */
export function createLeakedMarkupStreamFilter(): LeakedMarkupStreamFilter {
  let pending = '';
  let capturing = false;
  let captured = '';

  return {
    flush() {
      if (capturing) {
        const leakedToolCalls = extractLeakedDsmlToolCalls(captured);
        const { cleaned } = stripLeakedToolMarkup(captured);
        captured = '';
        capturing = false;
        return { leakedToolCalls, text: cleaned };
      }
      const text = pending;
      pending = '';
      return { leakedToolCalls: [], text };
    },

    push(delta: string): string {
      if (!delta) return '';
      if (capturing) {
        captured += delta;
        return '';
      }

      const combined = pending + delta;
      const prefixIdx = findPendingDsmlPrefixIndex(combined);
      if (prefixIdx === -1) {
        pending = '';
        return combined;
      }

      const safeEmit = combined.slice(0, prefixIdx);
      const rest = combined.slice(prefixIdx);
      if (DSML_TAG_START_RE.test(rest)) {
        pending = '';
        capturing = true;
        captured = rest;
      } else {
        pending = rest;
      }
      return safeEmit;
    },
  };
}
