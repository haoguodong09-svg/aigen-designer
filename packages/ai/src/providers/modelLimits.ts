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

export function setCachedEffectiveMaxTokens(
  providerId: string,
  modelId: string,
  maxTokens: null | number,
): void {
  const normalized =
    maxTokens === null ? null : (normalizePositiveInt(maxTokens) ?? null);
  effectiveMaxTokensCache.set(cacheKey(providerId, modelId), normalized);
}

export type ProviderErrorKind =
  | 'auth'
  | 'context_overflow'
  | 'max_tokens'
  | 'other'
  | 'rate_limit'
  | 'transient';

export interface ClassifiedProviderError {
  kind: ProviderErrorKind;
  retryAfterMs?: number;
  status?: number;
}

const CONTEXT_OVERFLOW_PATTERNS: RegExp[] = [
  /context_length_exceeded/i,
  /maximum context length/i,
  /max(?:imum)? context (?:window|size|length)/i,
  /context window.*(?:exceed|limit|too large|overflow)/i,
  /prompt is too long/i,
  /prompt too long/i,
  /input length exceeds/i,
  /input is too long/i,
  /input token count.*exceed/i,
  /token count exceeds/i,
  /exceeds (?:the )?(?:maximum|max|model(?:'s)?|available) (?:number of )?(?:tokens|context)/i,
  /request too large/i,
  /too many tokens/i,
  /reduce the length of the messages/i,
  /exceeds the available context size/i,
];

const AUTH_ERROR_PATTERNS: RegExp[] = [
  /invalid_api_key/i,
  /api key/i,
  /invalid key/i,
  /bad key/i,
  /unauthorized/i,
  /authentication/i,
  /permission denied/i,
  /access denied/i,
  /\bforbidden\b/i,
];

const RATE_LIMIT_PATTERNS: RegExp[] = [
  /rate_limit/i,
  /rate limit/i,
  /too many requests/i,
  /requests per minute/i,
  /tokens per minute/i,
  /quota exceeded/i,
  /insufficient_quota/i,
  /resource_exhausted/i,
  /throttl/i,
];

const TRANSIENT_ERROR_PATTERNS: RegExp[] = [
  /overloaded/i,
  /service unavailable/i,
  /bad gateway/i,
  /gateway timeout/i,
  /internal server error/i,
  /upstream connect error/i,
  /temporarily unavailable/i,
  /stream interrupted/i,
  /socket hang up/i,
  /connection reset/i,
  /network error/i,
  /fetch failed/i,
  /econnreset/i,
  /econnrefused/i,
  /etimedout/i,
  /\bepipe\b/i,
  /timed? out/i,
  /timeout/i,
  /\bterminated\b/i,
];

function getHeaderValue(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  const h = headers as Record<string, unknown> & {
    get?: (k: string) => null | string;
  };
  if (typeof h.get === 'function') {
    const val = h.get(name);
    return typeof val === 'string' && val.trim() ? val.trim() : undefined;
  }
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(h)) {
    if (
      k.toLowerCase() === lower &&
      (typeof v === 'string' || typeof v === 'number')
    ) {
      const str = String(v).trim();
      if (str) return str;
    }
  }
  return undefined;
}

function parseRetryAfterValue(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.round(raw * 1000);
  }
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const secs = Number.parseFloat(trimmed);
    if (Number.isFinite(secs) && secs >= 0) {
      return Math.round(secs * 1000);
    }
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return undefined;
}

function parseRetryAfterFromMessage(message: string): number | undefined {
  const msMatch = message.match(
    /(?:retry|try again)\s+(?:after|in)\s+(\d+(?:\.\d+)?)\s*(?:ms|milliseconds?)\b/i,
  );
  if (msMatch?.[1]) {
    const val = Number.parseFloat(msMatch[1]);
    if (Number.isFinite(val) && val >= 0) return Math.round(val);
  }
  const secMatch = message.match(
    /(?:retry[\s-]*after[:\s]+|retry\s+in\s+|try again in\s+)(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)?\b/i,
  );
  if (secMatch?.[1]) {
    const val = Number.parseFloat(secMatch[1]);
    if (Number.isFinite(val) && val >= 0 && val <= 3600) {
      return Math.round(val * 1000);
    }
  }
  return undefined;
}

function extractErrorDetails(error: unknown): {
  code?: string;
  isAbort: boolean;
  message: string;
  retryAfterMs?: number;
  status?: number;
} {
  if (typeof error === 'string') {
    const statusMatch = error.match(/\bHTTP\s+(\d{3})\b/i);
    return {
      isAbort: false,
      message: error,
      retryAfterMs: parseRetryAfterFromMessage(error),
      status: statusMatch?.[1]
        ? Number.parseInt(statusMatch[1], 10)
        : undefined,
    };
  }
  if (!error || typeof error !== 'object') {
    return { isAbort: false, message: String(error ?? '') };
  }

  const err = error as Record<string, any>;
  const isAbort = err.name === 'AbortError' || err.code === 'ABORT_ERR';
  const nestedError =
    err.error && typeof err.error === 'object'
      ? (err.error as Record<string, any>)
      : undefined;
  const cause =
    err.cause && typeof err.cause === 'object'
      ? (err.cause as Record<string, any>)
      : undefined;

  const messageParts = [
    typeof err.message === 'string' ? err.message : '',
    typeof nestedError?.message === 'string' ? nestedError.message : '',
    typeof cause?.message === 'string' ? cause.message : '',
  ].filter(Boolean);
  const message = messageParts.join(' | ');

  const rawCode = nestedError?.code ?? err.code ?? cause?.code;
  const code = typeof rawCode === 'string' ? rawCode : undefined;

  let status: number | undefined;
  const candidateStatus = err.status ?? err.statusCode ?? err.response?.status;
  if (
    typeof candidateStatus === 'number' &&
    Number.isInteger(candidateStatus) &&
    candidateStatus >= 100 &&
    candidateStatus <= 599
  ) {
    status = candidateStatus;
  } else {
    const statusMatch = message.match(/\bHTTP\s+(\d{3})\b/i);
    if (statusMatch?.[1]) {
      status = Number.parseInt(statusMatch[1], 10);
    }
  }

  let retryAfterMs: number | undefined;
  if (
    typeof err.retryAfterMs === 'number' &&
    Number.isFinite(err.retryAfterMs) &&
    err.retryAfterMs >= 0
  ) {
    retryAfterMs = Math.round(err.retryAfterMs);
  } else {
    const headerVal =
      getHeaderValue(err.headers, 'retry-after') ??
      getHeaderValue(err.response?.headers, 'retry-after') ??
      err.retryAfter;
    retryAfterMs =
      parseRetryAfterValue(headerVal) ?? parseRetryAfterFromMessage(message);
  }

  return { code, isAbort, message, retryAfterMs, status };
}

/**
 * 规范化错误分类（覆盖 OpenAI / DeepSeek / Anthropic / Gemini / Ollama 常见错误与 Retry-After）
 */
export function classifyProviderError(error: unknown): ClassifiedProviderError {
  const { code, isAbort, message, retryAfterMs, status } =
    extractErrorDetails(error);
  const result: ClassifiedProviderError = { kind: 'other' };
  if (status !== undefined) result.status = status;
  if (retryAfterMs !== undefined) result.retryAfterMs = retryAfterMs;

  if (isAbort) {
    return result;
  }

  const lowerCode = (code ?? '').toLowerCase();
  const combined = `${code ?? ''} ${message}`;

  // 1. Context overflow（优先判定，避免带 max_tokens 的超长提示词错误被误分类）
  if (
    lowerCode === 'context_length_exceeded' ||
    CONTEXT_OVERFLOW_PATTERNS.some((re) => re.test(combined)) ||
    (status === 413 && /token|prompt|context|message|large/i.test(combined))
  ) {
    result.kind = 'context_overflow';
    return result;
  }

  // 2. Output max_tokens parameter error
  if (
    (status === 400 || status === 422 || status === undefined) &&
    isMaxTokensParamError(status ?? 400, combined) &&
    /invalid|range|at most|less than|too large|must be|unsupported|unknown|exceed|limit/i.test(
      combined,
    )
  ) {
    result.kind = 'max_tokens';
    return result;
  }

  // 3. Rate limit (HTTP 429 / quota / RESOURCE_EXHAUSTED)
  if (
    status === 429 ||
    lowerCode === 'rate_limit_exceeded' ||
    lowerCode === 'rate_limit_error' ||
    lowerCode === 'insufficient_quota' ||
    lowerCode === 'resource_exhausted' ||
    RATE_LIMIT_PATTERNS.some((re) => re.test(combined))
  ) {
    result.kind = 'rate_limit';
    return result;
  }

  // 4. Auth / permission errors
  if (
    status === 401 ||
    status === 403 ||
    lowerCode === 'invalid_api_key' ||
    lowerCode === 'authentication_error' ||
    lowerCode === 'permission_denied' ||
    AUTH_ERROR_PATTERNS.some((re) => re.test(combined))
  ) {
    result.kind = 'auth';
    return result;
  }

  // 5. Transient upstream / network / timeout errors
  if (
    status === 408 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    status === 529 ||
    lowerCode === 'overloaded_error' ||
    lowerCode === 'server_error' ||
    lowerCode === 'econnreset' ||
    lowerCode === 'etimedout' ||
    lowerCode === 'econnrefused' ||
    lowerCode === 'epipe' ||
    lowerCode === 'und_err_socket' ||
    lowerCode === 'und_err_connect_timeout' ||
    TRANSIENT_ERROR_PATTERNS.some((re) => re.test(combined))
  ) {
    result.kind = 'transient';
    return result;
  }

  return result;
}

export function isContextOverflowError(error: unknown): boolean {
  return classifyProviderError(error).kind === 'context_overflow';
}

export function isRetryableProviderError(error: unknown): boolean {
  const { kind } = classifyProviderError(error);
  return kind === 'rate_limit' || kind === 'transient';
}

/**
 * 统一安全输出上限计算（供 tokenBudget 与各协议适配器共享，避免预留与下发口径错位）
 * - 始终 <= Math.floor(contextWindow * 0.5)
 * - 对极小窗口保持 >= 256 的安全下限
 */
export function resolveSafeMaxOutputTokens(limits: {
  contextWindow: number;
  maxOutputTokens?: number;
}): number {
  const contextWindow = normalizePositiveInt(limits.contextWindow) ?? 64_000;
  const halfWindowCap = Math.max(256, Math.floor(contextWindow * 0.5));
  const explicitMax = normalizePositiveInt(limits.maxOutputTokens);
  if (explicitMax !== undefined) {
    return Math.max(256, Math.min(explicitMax, halfWindowCap));
  }
  const defaultCap = Math.min(8192, Math.floor(contextWindow * 0.25));
  return Math.max(256, Math.min(defaultCap, halfWindowCap));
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
  const maxOutputTokens = resolveSafeMaxOutputTokens({
    contextWindow,
    maxOutputTokens: rawMaxOutput,
  });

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
  const scaled = limits.contextWindow * 8;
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
  void res.body?.cancel().catch(() => {});
  return args.send(args.body);
}
