import type { ModelCapabilities } from '@aigen-designer/types';

export interface ModelLimits {
  contextWindow: number;
  maxOutputTokens: number;
}

export type MaxTokensWireField =
  | 'gemini_max_output_tokens'
  | 'max_output_tokens'
  | 'max_tokens'
  | 'ollama_num_predict';

/**
 * 会话级有效输出上限回退缓存：key = `${providerId}::${modelId}`
 * 值为降档后的正整数上限，或 null（表示上游拒绝该字段，应省略）
 */
const effectiveMaxTokensCache = new Map<string, null | number>();

function cacheKey(providerId: string, modelId: string): string {
  return `${providerId}::${modelId}`;
}

export function clearMaxTokensFallbackCache(): void {
  effectiveMaxTokensCache.clear();
}

export function getCachedEffectiveMaxTokens(
  providerId: string,
  modelId: string,
): null | number | undefined {
  return effectiveMaxTokensCache.get(cacheKey(providerId, modelId));
}

function normalizePositiveInt(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return Math.floor(value);
}

/**
 * 主流模型家族默认上下文窗口与单次最大输出 Token 矩阵
 */
export function inferModelLimits(
  modelId: string,
  meta?: {
    contextWindow?: number;
    maxOutputTokens?: number;
  },
): ModelLimits {
  const id = modelId.toLowerCase();

  let defaultContext = 64_000;
  let defaultMaxOutput = 8192;

  if (id.includes('gemini')) {
    defaultContext = 1_048_576;
    defaultMaxOutput =
      id.includes('gemini-2.5') || id.includes('gemini-3') ? 65_536 : 8192;
  } else if (id.includes('claude')) {
    defaultContext = 200_000;
    defaultMaxOutput =
      id.includes('claude-4') ||
      id.includes('claude-sonnet-4') ||
      id.includes('claude-opus-4') ||
      id.includes('claude-3-7') ||
      id.includes('claude-3.7')
        ? 64_000
        : 8192;
  } else if (id.includes('gpt-5')) {
    defaultContext = 400_000;
    defaultMaxOutput = 128_000;
  } else if (id.includes('gpt-4.1')) {
    defaultContext = 1_047_576;
    defaultMaxOutput = 32_768;
  } else if (
    /^o[134](?:-|$|\.)/.test(id) ||
    id.includes('/o1') ||
    id.includes('/o3') ||
    id.includes('/o4')
  ) {
    defaultContext = 200_000;
    defaultMaxOutput = 100_000;
  } else if (id.includes('gpt-4o')) {
    defaultContext = 128_000;
    defaultMaxOutput = 16_384;
  } else if (id.includes('deepseek')) {
    defaultContext = 128_000;
    if (id.includes('r1') || id.includes('reasoner')) {
      defaultMaxOutput = 64_000;
    } else if (id.includes('deepseek-v4')) {
      defaultMaxOutput = 32_768;
    } else {
      defaultMaxOutput = 8192;
    }
  } else if (id.includes('qwen')) {
    defaultContext = 128_000;
    defaultMaxOutput =
      id.includes('qwen3') || id.includes('qwq') ? 32_768 : 8192;
  } else if (id.includes('glm-5')) {
    defaultContext = 200_000;
    defaultMaxOutput = 65_536;
  } else if (id.includes('glm-4.5') || id.includes('glm-4.6')) {
    defaultContext = 128_000;
    defaultMaxOutput = 16_384;
  } else if (id.includes('glm-4')) {
    defaultContext = 128_000;
    defaultMaxOutput = 8192;
  } else if (id.includes('moonshot') || id.includes('kimi')) {
    defaultContext = 128_000;
    defaultMaxOutput = id.includes('k2') ? 16_384 : 8192;
  } else if (id.includes('doubao-seed') || id.includes('doubao')) {
    defaultContext = 128_000;
    defaultMaxOutput = 16_384;
  }

  const contextWindow =
    normalizePositiveInt(meta?.contextWindow) ?? defaultContext;
  const rawMaxOutput =
    normalizePositiveInt(meta?.maxOutputTokens) ?? defaultMaxOutput;
  const maxOutputTokens = Math.min(
    rawMaxOutput,
    Math.max(1024, Math.floor(contextWindow * 0.5)),
  );

  return { contextWindow, maxOutputTokens };
}

/**
 * 解析运行时生效的模型上下限（用户覆写 > 接口发现值 > 家族默认值）
 */
export function resolveModelLimits(
  modelId: string,
  capabilities?: Partial<ModelCapabilities>,
): ModelLimits {
  return inferModelLimits(modelId, {
    contextWindow: capabilities?.contextWindow,
    maxOutputTokens: capabilities?.maxOutputTokens,
  });
}

/**
 * 根据模型上下文窗口计算 Harness 多轮循环默认总 Token 熔断预算（扣除缓存后口径）
 */
export function resolveHarnessTokenBudget(limits: ModelLimits): number {
  const scaled = limits.contextWindow * 4;
  return Math.max(400_000, Math.min(2_000_000, scaled));
}

export function formatTokenCountCompact(tokens?: number): string {
  if (!tokens || tokens <= 0) return '-';
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    const formatted = Number.isInteger(m)
      ? String(m)
      : m.toFixed(1).replace(/\.0$/, '');
    return `${formatted}M`;
  }
  if (tokens >= 1000) {
    // 对齐行业常规写法：128000 -> 128K, 32768 -> 32K, 65536 -> 64K
    let k: number;
    if (tokens % 1000 === 0) k = tokens / 1000;
    else if (tokens % 1024 === 0) k = tokens / 1024;
    else k = Math.floor(tokens / 1000);
    return `${k}K`;
  }
  return String(tokens);
}

/**
 * 将 maxTokens 写入不同协议对应的请求体字段
 */
export function applyMaxTokensToBody(
  body: Record<string, unknown>,
  field: MaxTokensWireField,
  maxTokens: null | number | undefined,
): void {
  if (maxTokens === undefined || maxTokens === null) {
    switch (field) {
      case 'gemini_max_output_tokens': {
        const genConfig = body.generationConfig as
          | Record<string, unknown>
          | undefined;
        if (genConfig) delete genConfig.maxOutputTokens;

        break;
      }
      case 'max_output_tokens': {
        delete body.max_output_tokens;
        break;
      }
      case 'max_tokens': {
        delete body.max_tokens;
        break;
      }
      case 'ollama_num_predict': {
        const options = body.options as Record<string, unknown> | undefined;
        if (options) delete options.num_predict;

        break;
      }
      // No default
    }
    return;
  }

  const safeValue = Math.max(256, Math.floor(maxTokens));
  switch (field) {
    case 'gemini_max_output_tokens': {
      const genConfig = (body.generationConfig ?? {}) as Record<
        string,
        unknown
      >;
      genConfig.maxOutputTokens = safeValue;
      body.generationConfig = genConfig;

      break;
    }
    case 'max_output_tokens': {
      body.max_output_tokens = safeValue;

      break;
    }
    case 'max_tokens': {
      body.max_tokens = safeValue;

      break;
    }
    case 'ollama_num_predict': {
      const options = (body.options ?? {}) as Record<string, unknown>;
      options.num_predict = safeValue;
      body.options = options;

      break;
    }
    // No default
  }
}

export function isMaxTokensParamError(
  status: number,
  message: string,
): boolean {
  if (status !== 400 && status !== 422) return false;
  const lower = message.toLowerCase();
  return (
    lower.includes('max_tokens') ||
    lower.includes('max_completion_tokens') ||
    lower.includes('max_output_tokens') ||
    lower.includes('maxoutputtokens') ||
    lower.includes('num_predict')
  );
}

/**
 * 尝试从上游 400/422 错误文本中提取明确允许的最大输出 token 上限
 */
export function parseMaxTokensLimitFromError(
  message: string,
): number | undefined {
  const patterns = [
    /(?:<=|less than or equal to|at most|maximum(?: is| of)?|max(?:imum)? allowed(?: is)?|range\s*(?:\[\s*)?\d+\s*,)\s*(\d{3,7})/i,
    /supports? at most\s*(\d{3,7})/i,
    /\[1,\s*(\d{3,7})\]/,
  ];
  for (const re of patterns) {
    const match = message.match(re);
    if (match?.[1]) {
      const num = Number.parseInt(match[1], 10);
      if (Number.isFinite(num) && num >= 256 && num <= 1_000_000) {
        return num;
      }
    }
  }
  return undefined;
}

function pickNextFallbackMaxTokens(
  current: number,
  errorText: string,
): null | number {
  const parsed = parseMaxTokensLimitFromError(errorText);
  if (parsed !== undefined && parsed < current) {
    return parsed;
  }
  const ladder = [65_536, 32_768, 16_384, 8192];
  for (const step of ladder) {
    if (step < current) return step;
  }
  return null;
}

/**
 * 解析本次请求应下发的 maxTokens（若命中会话降档缓存则直接采用降档值）
 */
export function resolveRequestMaxTokens(
  providerId: string,
  modelId: string,
  desiredMaxTokens: number,
): null | number {
  const cached = getCachedEffectiveMaxTokens(providerId, modelId);
  if (cached === null) return null;
  if (typeof cached === 'number') {
    return Math.min(desiredMaxTokens, cached);
  }
  return desiredMaxTokens;
}

/**
 * 执行带 maxTokens 自动降档回退的请求（可包裹 fetchWithThinkingFallback）。
 * 当网关返回 400/422 且明确指向 max_tokens 上限超限时，自动解析上限或按阶梯降档重试一次并缓存。
 */
export async function fetchWithMaxTokensFallback(args: {
  body: Record<string, unknown>;
  field: MaxTokensWireField;
  modelId: string;
  providerId: string;
  requestedMaxTokens: null | number;
  send: (body: Record<string, unknown>) => Promise<Response>;
}): Promise<Response> {
  const res = await args.send(args.body);
  if (
    res.ok ||
    args.requestedMaxTokens === null ||
    (res.status !== 400 && res.status !== 422)
  ) {
    return res;
  }

  let rawErr = '';
  try {
    rawErr = await res.clone().text();
  } catch {
    return res;
  }
  if (!isMaxTokensParamError(res.status, rawErr)) {
    return res;
  }

  const nextCap = pickNextFallbackMaxTokens(args.requestedMaxTokens, rawErr);
  effectiveMaxTokensCache.set(cacheKey(args.providerId, args.modelId), nextCap);
  applyMaxTokensToBody(args.body, args.field, nextCap);
  return args.send(args.body);
}
