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

import { normalizeDiscoveredModel } from '../modelDiscovery';
import {
  applyMaxTokensToBody,
  fetchWithMaxTokensFallback,
  resolveModelLimits,
  resolveRequestMaxTokens,
  resolveSafeMaxOutputTokens,
} from '../modelLimits';
import {
  buildProviderFetchRequest,
  parseNdjsonStream,
  throwForBadResponse,
} from '../streamParsers';
import {
  applyThinkingControl,
  fetchWithThinkingFallback,
  resolveThinkingProfile,
} from '../thinkingProfile';

function toOllamaMessages(messages: CanonicalMessage[]) {
  return messages.map((msg) => {
    if (msg.role === 'tool') {
      const toolMsg: Record<string, unknown> = {
        content: msg.content,
        role: 'tool',
      };
      if (msg.toolCallId) toolMsg.tool_call_id = msg.toolCallId;
      if (msg.toolName) toolMsg.tool_name = msg.toolName;
      return toolMsg;
    }
    if (msg.role === 'assistant' && msg.toolCalls?.length) {
      return {
        content: msg.content,
        role: 'assistant',
        tool_calls: msg.toolCalls.map((tc) => {
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = JSON.parse(tc.arguments || '{}') as Record<
              string,
              unknown
            >;
          } catch {
            parsedArgs = {};
          }
          return {
            ...(tc.id ? { id: tc.id } : {}),
            function: {
              arguments: parsedArgs,
              name: tc.name,
            },
          };
        }),
      };
    }
    return { content: msg.content, role: msg.role };
  });
}

export const ollamaNativeAdapter: ProviderAdapter = {
  protocol: 'ollama-native',

  async *streamChat(
    request: ProviderChatRequest,
  ): AsyncGenerator<ProviderStreamEvent> {
    const { headers, url } = buildProviderFetchRequest(
      request.provider,
      '/api/chat',
      { 'Content-Type': 'application/json' },
    );

    const body: Record<string, unknown> = {
      messages: toOllamaMessages(request.messages),
      model: request.model,
      stream: true,
    };
    if (request.jsonMode) body.format = 'json';
    const modelMeta = request.provider.fetchedModels.find(
      (m) => m.id === request.model,
    );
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
    const thinkingProfile = resolveThinkingProfile(
      request.provider,
      request.model,
      modelMeta?.capabilities,
    );
    const injectedThinking =
      request.thinkingEnabled === undefined
        ? false
        : applyThinkingControl(body, thinkingProfile, request.thinkingEnabled);
    const options: Record<string, unknown> = {};
    if (request.temperature !== undefined) {
      options.temperature = request.temperature;
    }
    if (modelLimits.contextWindow > 0) {
      options.num_ctx = Math.floor(modelLimits.contextWindow);
    }
    if (Object.keys(options).length > 0) {
      body.options = options;
    }
    applyMaxTokensToBody(body, 'ollama_num_predict', effectiveMaxTokens);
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

    const res = await fetchWithMaxTokensFallback({
      body,
      field: 'ollama_num_predict',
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
    if (!res.ok) {
      await throwForBadResponse(res);
    }
    if (!res.body) {
      throw new Error('Ollama 未返回可读取的响应流');
    }

    let callSeq = 0;

    for await (const chunk of parseNdjsonStream(res.body)) {
      const msg = chunk.message;
      if (typeof msg?.thinking === 'string' && msg.thinking) {
        yield { delta: msg.thinking, type: 'reasoning_delta' };
      }
      if (typeof msg?.content === 'string' && msg.content) {
        yield { delta: msg.content, type: 'text_delta' };
      }
      if (Array.isArray(msg?.tool_calls)) {
        for (const tc of msg.tool_calls) {
          callSeq += 1;
          yield {
            toolCall: {
              arguments: JSON.stringify(tc.function?.arguments ?? {}),
              id: `ollama_call_${Date.now()}_${callSeq}`,
              name: String(tc.function?.name ?? ''),
            },
            type: 'tool_call',
          };
        }
      }
      if (chunk.done) {
        const promptTokens = Number(chunk.prompt_eval_count ?? 0);
        const completionTokens = Number(chunk.eval_count ?? 0);
        if (promptTokens > 0 || completionTokens > 0) {
          yield {
            type: 'usage',
            usage: {
              completionTokens,
              promptTokens,
              totalTokens: promptTokens + completionTokens,
            },
          };
        }
      }
    }

    yield { type: 'done' };
  },

  async listModels(
    provider: AiProviderConfig,
    signal?: AbortSignal,
  ): Promise<DiscoveredModel[]> {
    const { headers, url } = buildProviderFetchRequest(provider, '/api/tags');
    const res = await fetch(url, { headers, method: 'GET', signal });
    if (!res.ok) {
      await throwForBadResponse(res);
    }
    const payload = (await res.json()) as Record<string, any>;
    const rawList: any[] = Array.isArray(payload?.models) ? payload.models : [];
    return rawList
      .filter((item) => item?.name)
      .map((item) =>
        normalizeDiscoveredModel({
          id: String(item.name),
          name: String(item.name),
          parameterSize:
            typeof item?.details?.parameter_size === 'string'
              ? item.details.parameter_size
              : undefined,
        }),
      )
      .sort((a, b) => a.id.localeCompare(b.id));
  },
};
