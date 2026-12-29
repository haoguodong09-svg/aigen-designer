import type {
  AiContextPressure,
  CanonicalMessage,
} from '@aigen-designer/types';

/**
 * 判断码点是否属于 CJK 汉字/标点/假名/韩文/全角字符（按 ~1.35 token 估算）
 */
function isCjkOrFullwidthCodePoint(code: number): boolean {
  return (
    (code >= 12_288 && code <= 12_351) || // U+3000..U+303F CJK Symbols and Punctuation
    (code >= 12_352 && code <= 12_543) || // U+3040..U+30FF Hiragana & Katakana
    (code >= 13_312 && code <= 19_903) || // U+3400..U+4DBF CJK Unified Ideographs Ext-A
    (code >= 19_968 && code <= 40_959) || // U+4E00..U+9FFF CJK Unified Ideographs
    (code >= 44_032 && code <= 55_215) || // U+AC00..U+D7AF Hangul Syllables
    (code >= 65_280 && code <= 65_519) // U+FF00..U+FFEF Halfwidth and Fullwidth Forms
  );
}

/**
 * 判断码点是否属于 JSON / 代码高密度结构标点（单独赋予更高权重）
 */
function isDenseSyntaxPunctuation(code: number): boolean {
  return (
    code === 34 || // "
    code === 44 || // ,
    code === 58 || // :
    code === 59 || // ;
    code === 91 || // [
    code === 92 || // \
    code === 93 || // ]
    code === 123 || // {
    code === 125 // }
  );
}

/**
 * 判断码点是否属于 Emoji 或辅助平面字符（代理对按单码点处理，~2.0 token）
 */
function isEmojiOrSupplementary(code: number): boolean {
  return (
    code > 65_535 ||
    (code >= 9728 && code <= 10_175) || // U+2600..U+27BF
    (code >= 65_024 && code <= 65_039) // U+FE00..U+FE0F
  );
}

/**
 * 轻量 Token 估算（按 Unicode 码点遍历）：
 * - CJK 汉字/Ext-A/标点/假名/韩文/全角：~1.35 token/字
 * - Emoji / 辅助平面字符：~2.0 token/码点
 * - 密集 JSON/代码结构标点：~0.45 token/字符（使密集 JSON 总体约 ~0.35–0.42）
 * - 普通 ASCII / 拉丁文本：~0.27 token/字符
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  let wide = 0;
  let emoji = 0;
  let densePunct = 0;
  let other = 0;

  for (let i = 0; i < text.length; ) {
    const code = text.codePointAt(i) ?? 0;
    i += code > 65_535 ? 2 : 1;

    if (isCjkOrFullwidthCodePoint(code)) {
      wide += 1;
    } else if (isEmojiOrSupplementary(code)) {
      emoji += 1;
    } else if (isDenseSyntaxPunctuation(code)) {
      densePunct += 1;
    } else {
      other += 1;
    }
  }

  return Math.ceil(wide * 1.35 + emoji * 2 + densePunct * 0.45 + other * 0.27);
}

export interface EstimateTokenOptions {
  /** 是否计入历史消息中的 reasoningContent（非 DeepSeek 等适配器发包时会剥离思考正文，应传 false） */
  includeReasoning?: boolean;
}

export function estimateMessageTokens(
  msg: CanonicalMessage,
  options?: EstimateTokenOptions,
): number {
  let total = 4 + estimateTextTokens(msg.content);
  if (options?.includeReasoning !== false && msg.reasoningContent) {
    total += estimateTextTokens(msg.reasoningContent);
  }
  if (msg.toolCalls) {
    for (const tc of msg.toolCalls) {
      total +=
        6 + estimateTextTokens(tc.name) + estimateTextTokens(tc.arguments);
    }
  }
  return total;
}

export function estimateConversationTokens(
  messages: CanonicalMessage[],
  options?: EstimateTokenOptions,
): number {
  return messages.reduce(
    (sum, msg) => sum + estimateMessageTokens(msg, options),
    0,
  );
}

/**
 * 估算单次请求中除消息历史外的固定开销（系统提示词 + 工具 JSON Schema）
 */
export function estimateRequestOverheadTokens(
  systemPrompt?: string,
  toolSchemas?: Array<unknown> | number | string,
): number {
  let total = 0;
  if (systemPrompt) {
    total += 4 + estimateTextTokens(systemPrompt);
  }
  if (typeof toolSchemas === 'number') {
    if (toolSchemas > 0) {
      total += Math.ceil(toolSchemas * 0.35);
    }
  } else if (typeof toolSchemas === 'string') {
    if (toolSchemas.length > 0) {
      total += estimateTextTokens(toolSchemas);
    }
  } else if (Array.isArray(toolSchemas) && toolSchemas.length > 0) {
    try {
      total += estimateTextTokens(JSON.stringify(toolSchemas));
    } catch {
      // 忽略不可序列化对象
    }
  }
  return total;
}

export interface TokenUsageAnchor {
  baseEstimatedTokens: number;
  realPromptTokens: number;
}

/**
 * 混合锚点估算：以最近一次真实上游 promptTokens 为基准，叠加本地增量估算变化
 */
export function estimateAnchoredPromptTokens(params: {
  anchor?: TokenUsageAnchor;
  includeReasoning?: boolean;
  messages: CanonicalMessage[];
  systemPrompt?: string;
  toolSchemasJsonLength?: number;
}): number {
  const currentEst =
    estimateConversationTokens(params.messages, {
      includeReasoning: params.includeReasoning,
    }) +
    estimateRequestOverheadTokens(
      params.systemPrompt,
      params.toolSchemasJsonLength,
    );
  if (!params.anchor || params.anchor.realPromptTokens <= 0) {
    return currentEst;
  }
  return Math.max(
    0,
    params.anchor.realPromptTokens +
      (currentEst - params.anchor.baseEstimatedTokens),
  );
}

export interface TokenBudgetConfig {
  compactionThresholdRatio: number;
  contextWindow: number;
  headroomTokens: number;
  messageBudgetTokens: number;
  pressureBudgetTokens: number;
  reserveOutputTokens: number;
  thresholdTokens: number;
}

export type TokenBudgetInfo = TokenBudgetConfig;

export interface ResolveTokenBudgetOptions {
  /** 经适配器/modelLimits 归一后的实际最大输出 token，确保与请求参数单一真源 */
  effectiveMaxOutputTokens?: number;
  /** 可选自定义安全余量 */
  headroomTokens?: number;
  /** 可选压缩阈值比例（默认 0.78） */
  thresholdRatio?: number;
}

export interface TokenBudgetLimitsInput {
  contextWindow?: number;
  maxOutputTokens?: number;
}

const DEFAULT_CONTEXT_WINDOW = 64_000;
const DEFAULT_THRESHOLD_RATIO = 0.78;
const MIN_CONTEXT_WINDOW = 1024;
const MIN_RESERVE_OUTPUT = 256;

/**
 * 解析上下文 Token 预算（兼容位置参数与对象参数两种签名）：
 * - 尊重低至 1024 的用户覆写窗口（不再将 4096 静默抬升为 8192）
 * - 保证恒等式：thresholdTokens + reserveOutputTokens <= contextWindow
 * - 自适应 headroom，同时兼容 4K–16K 小窗口与 128K–1M 云端大窗口
 */
export function resolveTokenBudget(
  limits: TokenBudgetLimitsInput,
  options?: ResolveTokenBudgetOptions,
): TokenBudgetConfig;
export function resolveTokenBudget(
  contextWindow?: number,
  maxOutputTokens?: number,
  options?: ResolveTokenBudgetOptions,
): TokenBudgetConfig;
export function resolveTokenBudget(
  contextWindowOrLimits:
    | number
    | TokenBudgetLimitsInput = DEFAULT_CONTEXT_WINDOW,
  maxOutputOrOptions?: number | ResolveTokenBudgetOptions,
  maybeOptions?: ResolveTokenBudgetOptions,
): TokenBudgetConfig {
  let rawWindow = DEFAULT_CONTEXT_WINDOW;
  let rawMaxOutput: number | undefined;
  let options: ResolveTokenBudgetOptions | undefined;

  if (
    typeof contextWindowOrLimits === 'object' &&
    contextWindowOrLimits !== null
  ) {
    rawWindow = contextWindowOrLimits.contextWindow ?? DEFAULT_CONTEXT_WINDOW;
    rawMaxOutput = contextWindowOrLimits.maxOutputTokens;
    options =
      typeof maxOutputOrOptions === 'object' && maxOutputOrOptions !== null
        ? maxOutputOrOptions
        : undefined;
  } else {
    rawWindow = contextWindowOrLimits ?? DEFAULT_CONTEXT_WINDOW;
    rawMaxOutput =
      typeof maxOutputOrOptions === 'number' ? maxOutputOrOptions : undefined;
    options = maybeOptions;
  }

  const contextWindow = Math.max(
    MIN_CONTEXT_WINDOW,
    Number.isFinite(rawWindow) ? Math.floor(rawWindow) : DEFAULT_CONTEXT_WINDOW,
  );

  const requestedOutput = options?.effectiveMaxOutputTokens ?? rawMaxOutput;
  const maxAllowedReserve = Math.max(
    MIN_RESERVE_OUTPUT,
    Math.floor(contextWindow * 0.5),
  );
  const defaultReserve = Math.min(
    8192,
    Math.max(MIN_RESERVE_OUTPUT, Math.floor(contextWindow * 0.15)),
  );
  const reserveOutputTokens =
    requestedOutput && Number.isFinite(requestedOutput) && requestedOutput > 0
      ? Math.min(Math.floor(requestedOutput), maxAllowedReserve)
      : defaultReserve;

  const messageBudgetTokens = Math.max(
    512,
    contextWindow - reserveOutputTokens,
  );
  const headroomTokens =
    options?.headroomTokens !== undefined &&
    Number.isFinite(options.headroomTokens)
      ? Math.max(0, Math.floor(options.headroomTokens))
      : Math.min(16_384, Math.max(512, Math.floor(messageBudgetTokens * 0.1)));
  const pressureBudgetTokens = Math.max(
    256,
    messageBudgetTokens - headroomTokens,
  );
  const compactionThresholdRatio =
    options?.thresholdRatio !== undefined &&
    options.thresholdRatio > 0 &&
    options.thresholdRatio < 1
      ? options.thresholdRatio
      : DEFAULT_THRESHOLD_RATIO;

  const maxSafeThreshold = Math.max(0, contextWindow - reserveOutputTokens);
  const thresholdTokens = Math.min(
    maxSafeThreshold,
    Math.floor(
      Math.min(contextWindow * compactionThresholdRatio, pressureBudgetTokens),
    ),
  );

  return {
    compactionThresholdRatio,
    contextWindow,
    headroomTokens,
    messageBudgetTokens,
    pressureBudgetTokens,
    reserveOutputTokens,
    thresholdTokens,
  };
}

export interface ShouldCompactOptions {
  anchor?: TokenUsageAnchor;
  extraTokens?: number;
  includeReasoning?: boolean;
  realPromptTokens?: number;
  systemPrompt?: string;
  toolSchemaChars?: number;
}

export function shouldCompactContext(
  messages: CanonicalMessage[],
  budget: TokenBudgetConfig,
  options?: number | ShouldCompactOptions,
): boolean {
  const threshold =
    budget.thresholdTokens ??
    Math.floor(
      (budget.contextWindow - budget.reserveOutputTokens) *
        budget.compactionThresholdRatio,
    );
  if (typeof options === 'number') {
    const used = estimateConversationTokens(messages) + Math.max(0, options);
    return used >= threshold;
  }
  if (
    options?.realPromptTokens !== undefined &&
    options.realPromptTokens >= threshold
  ) {
    return true;
  }
  const extraTokens = Math.max(0, options?.extraTokens ?? 0);
  const used = options?.anchor
    ? estimateAnchoredPromptTokens({
        anchor: options.anchor,
        includeReasoning: options.includeReasoning,
        messages,
        systemPrompt: options.systemPrompt,
        toolSchemasJsonLength: options.toolSchemaChars,
      }) + extraTokens
    : estimateConversationTokens(messages, {
        includeReasoning: options?.includeReasoning,
      }) +
      estimateRequestOverheadTokens(
        options?.systemPrompt,
        options?.toolSchemaChars,
      ) +
      extraTokens;
  return used >= threshold;
}

/**
 * 构建标准上下文压力快照：
 * - 主百分比口径：`windowRatio = usedTokens / contextWindow`（兼容字段 `usageRatio` 同值）
 * - 辅助预算口径：`budgetRatio = usedTokens / usableBudgetTokens`（`usableBudgetTokens = pressureBudgetTokens`）
 */
export function computeContextPressure(params: {
  budget: TokenBudgetConfig;
  cachedRatio?: number;
  compactions: number;
  estimatedTokens: number;
  realPromptTokens?: number;
}): AiContextPressure {
  const {
    budget,
    cachedRatio,
    compactions,
    estimatedTokens,
    realPromptTokens,
  } = params;
  const usedTokens =
    realPromptTokens !== undefined && realPromptTokens > 0
      ? realPromptTokens
      : Math.max(0, estimatedTokens);
  const usableBudgetTokens = budget.pressureBudgetTokens;
  const windowRatio =
    budget.contextWindow > 0 ? usedTokens / budget.contextWindow : 0;
  const budgetRatio =
    usableBudgetTokens > 0 ? usedTokens / usableBudgetTokens : 0;

  return {
    budgetRatio,
    ...(cachedRatio === undefined ? {} : { cachedRatio }),
    compactions,
    contextWindow: budget.contextWindow,
    estimatedTokens,
    ...(realPromptTokens === undefined ? {} : { realPromptTokens }),
    reservedOutputTokens: budget.reserveOutputTokens,
    thresholdTokens: budget.thresholdTokens,
    usableBudgetTokens,
    usageRatio: windowRatio,
    usedTokens,
    windowRatio,
  };
}
