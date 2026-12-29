import type {
  AiProviderConfig,
  CanonicalMessage,
  DiscoveredModel,
} from '@aigen-designer/types';

import type {
  ProviderAdapter,
  ProviderChatRequest,
  ProviderStreamEvent,
} from '../types';

import {
  isChatCapableModelId,
  normalizeDiscoveredModel,
} from '../modelDiscovery';
import {
  applyMaxTokensToBody,
  fetchWithMaxTokensFallback,
  isContextOverflowError,
  resolveModelLimits,
  resolveRequestMaxTokens,
  resolveSafeMaxOutputTokens,
  setCachedEffectiveMaxTokens,
} from '../modelLimits';
import {
  buildProviderFetchRequest,
  parseSseStream,
  throwForBadResponse,
} from '../streamParsers';
import {
  applyThinkingControl,
  fetchWithThinkingFallback,
  resolveThinkingProfile,
} from '../thinkingProfile';
import { createLeakedMarkupStreamFilter } from '../toolCallMarkupFilter';

function safeToolArgumentsJson(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '{}';
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return trimmed;
    }
    return JSON.stringify({ _value: parsed });
  } catch {
    return JSON.stringify({ _rawInvalid: trimmed.slice(0, 200) });
  }
}

function toOpenAiChatMessages(
  messages: CanonicalMessage[],
  options?: { preserveReasoningContent?: boolean },
) {
  const preserveReasoning = Boolean(options?.preserveReasoningContent);
  return messages
    .filter(
      (msg) =>
        msg.role === 'system' ||
        msg.role === 'user' ||
        msg.role === 'assistant' ||
        msg.role === 'tool',
    )
    .map((msg) => {
      if (msg.role === 'tool') {
        return {
          content: msg.content,
          role: 'tool',
          tool_call_id: msg.toolCallId ?? '',
        };
      }
      if (msg.role === 'assistant') {
        const out: Record<string, unknown> = {
          content: msg.content || null,
          role: 'assistant',
        };
        if (msg.toolCalls && msg.toolCalls.length > 0) {
          out.tool_calls = msg.toolCalls.map((tc) => ({
            function: {
              arguments: safeToolArgumentsJson(tc.arguments),
              name: tc.name,
            },
            id: tc.id,
            type: 'function',
          }));
          // 仅在显式开启思考模式时为 DeepSeek 历史 tool_calls 补齐 reasoning_content，
          // 避免 thinking=disabled 时混入 reasoning_content 触发 HTTP 400
          if (preserveReasoning) {
            out.reasoning_content = msg.reasoningContent ?? '';
          }
        } else if (preserveReasoning && msg.reasoningContent) {
          out.reasoning_content = msg.reasoningContent;
        }
        return out;
      }
      return {
        content: msg.content,
        role: msg.role,
      };
    });
}

function buildAuthHeaders(provider: AiProviderConfig): Record<string, string> {
  if (!provider.apiKey) return {};
  const token = provider.apiKey.trim().replace(/^Bearer\s+/i, '');
  if (!token) return {};
  return { Authorization: `Bearer ${token}` };
}

/**
 * 按 OpenAI 兼容服务商安全映射独立「思考」开关参数（同时支持显式开启与显式关闭）
 */
export function applyOpenAiThinkingParam(
  body: Record<string, unknown>,
  provider: AiProviderConfig,
  model: string,
  enabled: boolean,
): boolean {
  const profile = resolveThinkingProfile(provider, model);
  return applyThinkingControl(body, profile, enabled);
}

export const openaiChatAdapter: ProviderAdapter = {
  protocol: 'openai-chat',

  async *streamChat(
    request: ProviderChatRequest,
  ): AsyncGenerator<ProviderStreamEvent> {
    const { headers, url } = buildProviderFetchRequest(
      request.provider,
      '/chat/completions',
      {
        'Content-Type': 'application/json',
        ...buildAuthHeaders(request.provider),
      },
    );

    const modelMeta = request.provider.fetchedModels.find(
      (m) => m.id === request.model,
    );
    const thinkingProfile = resolveThinkingProfile(
      request.provider,
      request.model,
      modelMeta?.capabilities,
    );
    const isDeepSeekFamily =
      /deepseek/i.test(request.model) ||
      /deepseek/i.test(request.provider.baseUrl || '') ||
      /deepseek/i.test(request.provider.presetId || '');
    const preserveReasoningContent =
      isDeepSeekFamily &&
      (thinkingProfile.mode === 'always-on' ||
        Boolean(request.thinkingEnabled));

    const body: Record<string, unknown> = {
      messages: toOpenAiChatMessages(request.messages, {
        preserveReasoningContent,
      }),
      model: request.model,
      stream: true,
      stream_options: { include_usage: true },
    };
    if (request.temperature !== undefined)
      body.temperature = request.temperature;
    const modelLimits = resolveModelLimits(
      request.model,
      modelMeta?.capabilities,
    );
    const desiredMaxTokens = resolveSafeMaxOutputTokens({
      contextWindow: modelLimits.contextWindow,
      maxOutputTokens: request.maxTokens ?? modelLimits.maxOutputTokens,
    });
    const effectiveMaxTokens = resolveRequestMaxTokens(
      request.provider.id,
      request.model,
      desiredMaxTokens,
    );
    applyMaxTokensToBody(body, 'max_tokens', effectiveMaxTokens);
    if (request.jsonMode) {
      body.response_format = { type: 'json_object' };
    }
    const injectedThinking =
      request.thinkingEnabled === undefined
        ? false
        : applyThinkingControl(body, thinkingProfile, request.thinkingEnabled);
    if (request.tools && request.tools.length > 0) {
      body.tools = request.tools.map((tool) => ({
        function: {
          description: tool.description,
          name: tool.name,
          parameters: tool.parameters,
        },
        type: 'function',
      }));
    }

    let res = await fetchWithMaxTokensFallback({
      body,
      field: 'max_tokens',
      modelId: request.model,
      providerId: request.provider.id,
      requestedMaxTokens: effectiveMaxTokens,
      send: (nextBody) =>
        fetchWithThinkingFallback({
          body: nextBody,
          headers,
          injectedThinking,
          modelId: request.model,
          providerId: request.provider.id,
          signal: request.signal,
          url,
        }),
    });

    // 通用 HTTP 400 渐进恢复阶梯（应对网关仅返回 "Invalid request parameters" 而未指明具体字段的场景）
    if (!res.ok && res.status === 400) {
      let errPreview = '';
      try {
        errPreview = (await res.clone().text()).toLowerCase();
      } catch {
        errPreview = '';
      }
      const isAuthError =
        errPreview.includes('api key') ||
        errPreview.includes('bad key') ||
        errPreview.includes('unauthorized') ||
        errPreview.includes('authentication');
      const isOverflow = isContextOverflowError(errPreview);
      const isGenericParamError =
        !isAuthError &&
        !isOverflow &&
        (errPreview.includes('invalid request parameters') ||
          errPreview.includes('invalid_request_error') ||
          errPreview.includes('stream_options'));
      if (isGenericParamError) {
        // 恢复档 1：剥离 thinking / reasoning_content，保留 stream_options（仅在明确报错提及 stream_options 时剥离）
        const shouldStripStreamOptions =
          errPreview.includes('stream_options') && 'stream_options' in body;
        let strippedSomething = 'thinking' in body || shouldStripStreamOptions;
        const sanitizedMsgs = Array.isArray(body.messages)
          ? (body.messages as Array<Record<string, unknown>>).map((m) => {
              if (m && 'reasoning_content' in m) {
                strippedSomething = true;
                const { reasoning_content: _rc, ...rest } = m;
                return rest;
              }
              return m;
            })
          : body.messages;
        let recoveryBody1: Record<string, unknown> = {
          ...body,
          messages: sanitizedMsgs,
        };
        if (strippedSomething) {
          delete recoveryBody1.thinking;
          if (shouldStripStreamOptions) {
            delete recoveryBody1.stream_options;
          }
          void res.body?.cancel().catch(() => {});
          res = await fetch(url, {
            body: JSON.stringify(recoveryBody1),
            headers,
            method: 'POST',
            signal: request.signal,
          });
        } else {
          recoveryBody1 = body;
        }

        // 恢复档 2：若仍为 400，降档 max_tokens 至安全上限 8192，成功后写入缓存避免后续轮次重复 400
        if (
          !res.ok &&
          res.status === 400 &&
          typeof recoveryBody1.max_tokens === 'number' &&
          recoveryBody1.max_tokens > 8192
        ) {
          const fallbackCap = 8192;
          const recoveryBody2: Record<string, unknown> = {
            ...recoveryBody1,
            max_tokens: fallbackCap,
          };
          void res.body?.cancel().catch(() => {});
          res = await fetch(url, {
            body: JSON.stringify(recoveryBody2),
            headers,
            method: 'POST',
            signal: request.signal,
          });
          if (res.ok) {
            setCachedEffectiveMaxTokens(
              request.provider.id,
              request.model,
              fallbackCap,
            );
          }
        }
      }
    }
    if (!res.ok) {
      await throwForBadResponse(
        res,
        request.provider.apiKey ? [request.provider.apiKey] : [],
      );
    }
    if (!res.body) {
      throw new Error('上游未返回可读取的响应流');
    }

    const toolCallAcc = new Map<
      number,
      { arguments: string; id: string; name: string }
    >();
    const markupFilter = createLeakedMarkupStreamFilter();
    let finishReason: string | undefined;

    for await (const evt of parseSseStream(res.body)) {
      if (evt.data === '[DONE]') break;
      let chunk: Record<string, any>;
      try {
        chunk = JSON.parse(evt.data) as Record<string, any>;
      } catch {
        continue;
      }

      if (chunk.usage && typeof chunk.usage === 'object') {
        const promptTokens = Number(chunk.usage.prompt_tokens ?? 0);
        const completionTokens = Number(chunk.usage.completion_tokens ?? 0);
        yield {
          type: 'usage',
          usage: {
            cachedTokens: Number(
              chunk.usage.prompt_tokens_details?.cached_tokens ?? 0,
            ),
            completionTokens,
            promptTokens,
            reasoningTokens: Number(
              chunk.usage.completion_tokens_details?.reasoning_tokens ?? 0,
            ),
            totalTokens: Number(
              chunk.usage.total_tokens ?? promptTokens + completionTokens,
            ),
          },
        };
      }

      const choice = chunk.choices?.[0];
      if (!choice) continue;
      if (typeof choice.finish_reason === 'string') {
        finishReason = choice.finish_reason;
      }
      const delta = choice.delta;
      if (!delta) continue;

      const reasoning = delta.reasoning_content ?? delta.reasoning;
      if (typeof reasoning === 'string' && reasoning) {
        yield { delta: reasoning, type: 'reasoning_delta' };
      }
      if (typeof delta.content === 'string' && delta.content) {
        const cleanChunk = markupFilter.push(delta.content);
        if (cleanChunk) {
          yield { delta: cleanChunk, type: 'text_delta' };
        }
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const index = Number(tc.index ?? 0);
          const existing = toolCallAcc.get(index) ?? {
            arguments: '',
            id: '',
            name: '',
          };
          if (typeof tc.id === 'string' && tc.id) existing.id = tc.id;
          if (typeof tc.function?.name === 'string' && tc.function.name) {
            existing.name += tc.function.name;
          }
          if (typeof tc.function?.arguments === 'string') {
            existing.arguments += tc.function.arguments;
          }
          toolCallAcc.set(index, existing);
        }
      }
    }

    const flushedMarkup = markupFilter.flush();
    if (flushedMarkup.text) {
      yield { delta: flushedMarkup.text, type: 'text_delta' };
    }

    const sortedIndices = Array.from(toolCallAcc.keys()).sort((a, b) => a - b);
    for (const index of sortedIndices) {
      const tc = toolCallAcc.get(index);
      if (!tc?.name) continue;
      yield {
        toolCall: {
          arguments: tc.arguments || '{}',
          id: tc.id || `call_${Date.now()}_${index}`,
          name: tc.name,
        },
        type: 'tool_call',
      };
    }

    if (
      sortedIndices.length === 0 &&
      flushedMarkup.leakedToolCalls.length > 0
    ) {
      for (const tc of flushedMarkup.leakedToolCalls) {
        yield { toolCall: tc, type: 'tool_call' };
      }
    }

    yield { finishReason, type: 'done' };
  },

  async listModels(
    provider: AiProviderConfig,
    signal?: AbortSignal,
  ): Promise<DiscoveredModel[]> {
    const { headers, url } = buildProviderFetchRequest(
      provider,
      '/models',
      buildAuthHeaders(provider),
    );
    const res = await fetch(url, { headers, method: 'GET', signal });
    if (!res.ok) {
      await throwForBadResponse(res, provider.apiKey ? [provider.apiKey] : []);
    }
    const payload = (await res.json()) as Record<string, any>;
    const rawList: any[] = Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.models)
        ? payload.models
        : [];

    const seen = new Set<string>();
    const models: DiscoveredModel[] = [];
    for (const item of rawList) {
      const id = String(item?.id ?? item?.name ?? '').trim();
      if (!id || seen.has(id) || !isChatCapableModelId(id)) continue;
      seen.add(id);
      models.push(
        normalizeDiscoveredModel(
          {
            id,
            name: String(item?.display_name ?? item?.name ?? id),
            ownedBy:
              typeof item?.owned_by === 'string' ? item.owned_by : undefined,
          },
          {
            contextWindow:
              typeof item?.context_length === 'number'
                ? item.context_length
                : typeof item?.max_model_len === 'number'
                  ? item.max_model_len
                  : typeof item?.context_window === 'number'
                    ? item.context_window
                    : undefined,
            description:
              typeof item?.description === 'string'
                ? item.description
                : undefined,
            maxOutputTokens:
              typeof item?.max_output_tokens === 'number'
                ? item.max_output_tokens
                : typeof item?.max_completion_tokens === 'number'
                  ? item.max_completion_tokens
                  : typeof item?.top_provider?.max_completion_tokens ===
                      'number'
                    ? item.top_provider.max_completion_tokens
                    : undefined,
          },
        ),
      );
    }
    return models.sort((a, b) => a.id.localeCompare(b.id));
  },
};
