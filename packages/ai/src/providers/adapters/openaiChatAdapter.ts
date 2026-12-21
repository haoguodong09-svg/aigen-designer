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
  buildProviderFetchRequest,
  parseSseStream,
  throwForBadResponse,
} from '../streamParsers';

function toOpenAiChatMessages(messages: CanonicalMessage[]) {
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
              arguments: tc.arguments || '{}',
              name: tc.name,
            },
            id: tc.id,
            type: 'function',
          }));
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
  if (!provider.apiKey || provider.useProxy) return {};
  return { Authorization: `Bearer ${provider.apiKey}` };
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

    const body: Record<string, unknown> = {
      messages: toOpenAiChatMessages(request.messages),
      model: request.model,
      stream: true,
      stream_options: { include_usage: true },
    };
    if (request.temperature !== undefined)
      body.temperature = request.temperature;
    if (request.maxTokens !== undefined) body.max_tokens = request.maxTokens;
    if (request.jsonMode) {
      body.response_format = { type: 'json_object' };
    }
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

    const res = await fetch(url, {
      body: JSON.stringify(body),
      headers,
      method: 'POST',
      signal: request.signal,
    });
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
        yield { delta: delta.content, type: 'text_delta' };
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
                  : undefined,
            description:
              typeof item?.description === 'string'
                ? item.description
                : undefined,
          },
        ),
      );
    }
    return models.sort((a, b) => a.id.localeCompare(b.id));
  },
};
