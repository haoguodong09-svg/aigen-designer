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
  applyMaxTokensToBody,
  fetchWithMaxTokensFallback,
  resolveModelLimits,
  resolveRequestMaxTokens,
  resolveSafeMaxOutputTokens,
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
import { openaiChatAdapter } from './openaiChatAdapter';

function toResponsesPayload(messages: CanonicalMessage[]) {
  const instructions: string[] = [];
  const input: Array<Record<string, unknown>> = [];

  for (const msg of messages) {
    if (msg.role === 'system') {
      if (msg.content) instructions.push(msg.content);
      continue;
    }
    if (msg.role === 'user') {
      input.push({
        content: [{ text: msg.content, type: 'input_text' }],
        role: 'user',
      });
      continue;
    }
    if (msg.role === 'assistant') {
      if (msg.content) {
        input.push({
          content: [{ text: msg.content, type: 'output_text' }],
          role: 'assistant',
        });
      }
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        for (const tc of msg.toolCalls) {
          input.push({
            arguments: tc.arguments || '{}',
            call_id: tc.id,
            name: tc.name,
            type: 'function_call',
          });
        }
      }
      continue;
    }
    if (msg.role === 'tool') {
      input.push({
        call_id: msg.toolCallId ?? '',
        output: msg.content,
        type: 'function_call_output',
      });
    }
  }

  return {
    input,
    instructions: instructions.join('\n\n') || undefined,
  };
}

export const openaiResponsesAdapter: ProviderAdapter = {
  protocol: 'openai-responses',

  async *streamChat(
    request: ProviderChatRequest,
  ): AsyncGenerator<ProviderStreamEvent> {
    const authToken = request.provider.apiKey
      ?.trim()
      .replace(/^Bearer\s+/i, '');
    const authHeaders: Record<string, string> = authToken
      ? { Authorization: `Bearer ${authToken}` }
      : {};
    const { headers, url } = buildProviderFetchRequest(
      request.provider,
      '/responses',
      {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
    );

    const { input, instructions } = toResponsesPayload(request.messages);
    const body: Record<string, unknown> = {
      input,
      model: request.model,
      stream: true,
    };
    if (instructions) body.instructions = instructions;
    if (request.temperature !== undefined)
      body.temperature = request.temperature;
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
    applyMaxTokensToBody(body, 'max_output_tokens', effectiveMaxTokens);
    const thinkingProfile = resolveThinkingProfile(
      request.provider,
      request.model,
      modelMeta?.capabilities,
    );
    const injectedThinking =
      request.thinkingEnabled === undefined
        ? false
        : applyThinkingControl(body, thinkingProfile, request.thinkingEnabled);
    if (request.tools && request.tools.length > 0) {
      body.tools = request.tools.map((tool) => ({
        description: tool.description,
        name: tool.name,
        parameters: tool.parameters,
        type: 'function',
      }));
    }

    const res = await fetchWithMaxTokensFallback({
      body,
      field: 'max_output_tokens',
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
      await throwForBadResponse(
        res,
        request.provider.apiKey ? [request.provider.apiKey] : [],
      );
    }
    if (!res.body) {
      throw new Error('上游未返回可读取的响应流');
    }

    const pendingCalls = new Map<
      string,
      { arguments: string; callId: string; name: string }
    >();

    for await (const evt of parseSseStream(res.body)) {
      if (evt.data === '[DONE]') break;
      let payload: Record<string, any>;
      try {
        payload = JSON.parse(evt.data) as Record<string, any>;
      } catch {
        continue;
      }
      const eventType = evt.event ?? payload.type;

      if (
        eventType === 'response.output_text.delta' &&
        typeof payload.delta === 'string'
      ) {
        yield { delta: payload.delta, type: 'text_delta' };
      } else if (
        (eventType === 'response.reasoning_summary_text.delta' ||
          eventType === 'response.reasoning.delta') &&
        typeof payload.delta === 'string'
      ) {
        yield { delta: payload.delta, type: 'reasoning_delta' };
      } else if (
        eventType === 'response.output_item.added' &&
        payload.item?.type === 'function_call'
      ) {
        const key = String(payload.item.id ?? payload.item.call_id ?? '');
        pendingCalls.set(key, {
          arguments: String(payload.item.arguments ?? ''),
          callId: String(payload.item.call_id ?? key),
          name: String(payload.item.name ?? ''),
        });
      } else if (
        eventType === 'response.function_call_arguments.delta' &&
        typeof payload.delta === 'string'
      ) {
        const key = String(payload.item_id ?? '');
        const entry = pendingCalls.get(key);
        if (entry) entry.arguments += payload.delta;
      } else if (
        eventType === 'response.output_item.done' &&
        payload.item?.type === 'function_call'
      ) {
        const key = String(payload.item.id ?? payload.item.call_id ?? '');
        const existing = pendingCalls.get(key);
        yield {
          toolCall: {
            arguments: String(
              payload.item.arguments ?? existing?.arguments ?? '{}',
            ),
            id: String(payload.item.call_id ?? existing?.callId ?? key),
            name: String(payload.item.name ?? existing?.name ?? ''),
          },
          type: 'tool_call',
        };
        pendingCalls.delete(key);
      } else if (
        eventType === 'response.completed' &&
        payload.response?.usage
      ) {
        const u = payload.response.usage;
        const promptTokens = Number(u.input_tokens ?? 0);
        const completionTokens = Number(u.output_tokens ?? 0);
        yield {
          type: 'usage',
          usage: {
            cachedTokens: Number(u.input_tokens_details?.cached_tokens ?? 0),
            completionTokens,
            promptTokens,
            reasoningTokens: Number(
              u.output_tokens_details?.reasoning_tokens ?? 0,
            ),
            totalTokens: Number(
              u.total_tokens ?? promptTokens + completionTokens,
            ),
          },
        };
      }
    }

    yield { type: 'done' };
  },

  async listModels(
    provider: AiProviderConfig,
    signal?: AbortSignal,
  ): Promise<DiscoveredModel[]> {
    return openaiChatAdapter.listModels(provider, signal);
  },
};
