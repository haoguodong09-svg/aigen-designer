import type {
  AiProviderConfig,
  ModelCapabilities,
  ThinkingControlProfile,
} from '@aigen-designer/types';

const ALWAYS_ON_RE =
  /(?:^|\/)(?:deepseek-r1|deepseek-reasoner|qwq|o[134](?:-|$|\.)|gemini-2\.5-pro|gemini-3-pro)/i;

const HYBRID_THINKING_MODEL_RE =
  /deepseek-v3\.2|deepseek-v4|glm-4\.5|glm-4\.6|glm-5|qwen3|kimi-k2|doubao-seed|claude-3-7|claude-4|gemini-2\.5-flash|gemini-3-flash|gpt-5|thinking|reasoner/i;

const unsupportedCache = new Set<string>();

export function markThinkingUnsupported(
  providerId: string,
  modelId: string,
): void {
  unsupportedCache.add(`${providerId}::${modelId.toLowerCase()}`);
}

export function clearThinkingUnsupportedCache(): void {
  unsupportedCache.clear();
}

export function isThinkingMarkedUnsupported(
  providerId: string,
  modelId: string,
): boolean {
  return unsupportedCache.has(`${providerId}::${modelId.toLowerCase()}`);
}

/**
 * 基于协议、服务商预设、模型 ID 与能力标签，统一解析思考控制画像（Single Source of Truth）
 */
export function resolveThinkingProfile(
  provider: Pick<AiProviderConfig, 'baseUrl' | 'id' | 'presetId' | 'protocol'>,
  modelId: string,
  capabilities?: Partial<ModelCapabilities>,
): ThinkingControlProfile {
  const id = (modelId ?? '').trim().toLowerCase();
  const preset = (provider.presetId ?? '').toLowerCase();
  const baseUrl = (provider.baseUrl ?? '').toLowerCase();

  if (!id || isThinkingMarkedUnsupported(provider.id, id)) {
    return { mode: 'unsupported', strategy: 'none' };
  }

  // 1. 始终思考的纯推理模型（协议禁止或不支持关闭）
  if (ALWAYS_ON_RE.test(id)) {
    return { mode: 'always-on', strategy: 'none' };
  }

  const isHybrid =
    Boolean(capabilities?.thinking) || HYBRID_THINKING_MODEL_RE.test(id);

  // 2. 按协议精确映射
  if (provider.protocol === 'anthropic-messages') {
    return isHybrid
      ? { mode: 'toggleable', strategy: 'anthropic-thinking' }
      : { mode: 'unsupported', strategy: 'none' };
  }

  if (provider.protocol === 'google-gemini') {
    if (id.includes('gemini-2.5-flash') || id.includes('gemini-3-flash')) {
      return { mode: 'toggleable', strategy: 'gemini-budget' };
    }
    return isHybrid
      ? { mode: 'always-on', strategy: 'none' }
      : { mode: 'unsupported', strategy: 'none' };
  }

  if (provider.protocol === 'ollama-native') {
    return isHybrid
      ? { mode: 'toggleable', strategy: 'ollama-think' }
      : { mode: 'unsupported', strategy: 'none' };
  }

  if (provider.protocol === 'openai-responses') {
    return isHybrid
      ? { mode: 'toggleable', strategy: 'responses-reasoning' }
      : { mode: 'unsupported', strategy: 'none' };
  }

  // 3. openai-chat 兼容协议（按厂商差异精确映射）
  if (!isHybrid) {
    return { mode: 'unsupported', strategy: 'none' };
  }

  if (preset === 'dashscope' || baseUrl.includes('dashscope')) {
    return { mode: 'toggleable', strategy: 'dashscope-enable-thinking' };
  }
  if (preset === 'openrouter' || baseUrl.includes('openrouter.ai')) {
    return { mode: 'toggleable', strategy: 'openrouter-reasoning' };
  }
  if (
    preset === 'openai' ||
    baseUrl.includes('api.openai.com') ||
    /^gpt-5/i.test(id)
  ) {
    return { mode: 'toggleable', strategy: 'openai-reasoning-effort' };
  }

  // DeepSeek / SCNet / 智谱 GLM / 火山方舟 / 硅基流动 / LM Studio 等混合推理端点
  return { mode: 'toggleable', strategy: 'openai-chat-thinking' };
}

/**
 * 将「思考开/关」意图显式写入请求体（仅在 toggleable 策略下同时支持显式 ON 与 OFF）。
 * 返回是否向请求体注入了思考控制字段（供 400 自动回退判断）。
 */
export function applyThinkingControl(
  body: Record<string, unknown>,
  profile: ThinkingControlProfile,
  enabled: boolean,
  options?: { maxTokens?: number },
): boolean {
  if (profile.mode !== 'toggleable' || profile.strategy === 'none') {
    return false;
  }

  switch (profile.strategy) {
    case 'anthropic-thinking': {
      if (enabled) {
        const maxTokens = options?.maxTokens ?? 4096;
        const budgetTokens =
          maxTokens >= 16_384
            ? Math.min(16_384, Math.floor(maxTokens * 0.25))
            : Math.min(2048, Math.max(1024, maxTokens - 1024));
        body.max_tokens = Math.max(maxTokens, budgetTokens + 4096);
        body.thinking = { budget_tokens: budgetTokens, type: 'enabled' };
        delete body.temperature;
      } else {
        body.thinking = { type: 'disabled' };
      }
      return true;
    }
    case 'dashscope-enable-thinking': {
      body.enable_thinking = enabled;
      return true;
    }
    case 'gemini-budget': {
      const genConfig = (body.generationConfig ?? {}) as Record<
        string,
        unknown
      >;
      genConfig.thinkingConfig = enabled
        ? { includeThoughts: true, thinkingBudget: 2048 }
        : { thinkingBudget: 0 };
      body.generationConfig = genConfig;
      return true;
    }
    case 'ollama-think': {
      body.think = enabled;
      return true;
    }
    case 'openai-chat-thinking': {
      body.thinking = { type: enabled ? 'enabled' : 'disabled' };
      return true;
    }
    case 'openai-reasoning-effort': {
      body.reasoning_effort = enabled ? 'medium' : 'minimal';
      return true;
    }
    case 'openrouter-reasoning': {
      body.reasoning = { enabled };
      return true;
    }
    case 'responses-reasoning': {
      body.reasoning = enabled
        ? { effort: 'medium', summary: 'auto' }
        : { effort: 'minimal' };
      return true;
    }
    default: {
      return false;
    }
  }
}

/**
 * 剥离请求体中所有思考控制字段（用于 400 自动回退重试）
 */
export function stripThinkingControl(body: Record<string, unknown>): void {
  delete body.thinking;
  delete body.enable_thinking;
  delete body.reasoning;
  delete body.reasoning_effort;
  delete body.think;
  if (body.generationConfig && typeof body.generationConfig === 'object') {
    const gen = body.generationConfig as Record<string, unknown>;
    delete gen.thinkingConfig;
  }
}

/**
 * 判断 HTTP 400 错误是否由不兼容的思考控制字段引起
 */
export function isThinkingParamError(status: number, message: string): boolean {
  if (status !== 400 && status !== 422) return false;
  const lower = message.toLowerCase();
  return (
    lower.includes('thinking') ||
    lower.includes('enable_thinking') ||
    lower.includes('reasoning_effort') ||
    lower.includes('extra_forbidden') ||
    (lower.includes('reasoning') &&
      (lower.includes('unknown') ||
        lower.includes('unsupported') ||
        lower.includes('invalid') ||
        lower.includes('unexpected')))
  );
}

/**
 * 若本次请求注入了思考控制字段且上游返回 HTTP 400/422 参数不兼容错误，
 * 自动剥离思考字段并重试一次，同时把该 (providerId, model) 标记为 unsupported。
 */
export async function fetchWithThinkingFallback(args: {
  body: Record<string, unknown>;
  headers: Record<string, string>;
  injectedThinking: boolean;
  modelId: string;
  providerId: string;
  signal?: AbortSignal;
  url: string;
}): Promise<Response> {
  const res = await fetch(args.url, {
    body: JSON.stringify(args.body),
    headers: args.headers,
    method: 'POST',
    signal: args.signal,
  });
  if (
    res.ok ||
    !args.injectedThinking ||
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
  if (!isThinkingParamError(res.status, rawErr)) {
    return res;
  }

  markThinkingUnsupported(args.providerId, args.modelId);
  stripThinkingControl(args.body);
  void res.body?.cancel().catch(() => {});
  return fetch(args.url, {
    body: JSON.stringify(args.body),
    headers: args.headers,
    method: 'POST',
    signal: args.signal,
  });
}
