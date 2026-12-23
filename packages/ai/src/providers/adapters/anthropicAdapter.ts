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
  inferModelLimits,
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

const ANTHROPIC_VERSION = '2023-06-01';

function buildAnthropicHeaders(
  provider: AiProviderConfig,
): Record<string, string> {
  const headers: Record<string, string> = {
    'anthropic-version': ANTHROPIC_VERSION,
  };
  const key = provider.apiKey?.trim();
  if (key) {
    headers['x-api-key'] = key;
  }
  return headers;
}

function toAnthropicMessages(messages: CanonicalMessage[]) {
  const systemParts: string[] = [];
  const rawTurns: Array<{ content: unknown[]; role: 'assistant' | 'user' }> =
    [];

  for (const msg of messages) {
    if (msg.role === 'system') {
      if (msg.content) systemParts.push(msg.content);
      continue;
    }
    if (msg.role === 'user') {
      rawTurns.push({
        content: [{ text: msg.content, type: 'text' }],
        role: 'user',
      });
      continue;
    }
    if (msg.role === 'assistant') {
      const blocks: unknown[] = [];
      if (msg.content) {
        blocks.push({ text: msg.content, type: 'text' });
      }
      if (msg.toolCalls) {
        for (const tc of msg.toolCalls) {
          let input: Record<string, unknown> = {};
          const trimmed = (tc.arguments ?? '').trim();
          if (trimmed) {
            try {
              const parsed: unknown = JSON.parse(trimmed);
              input =
                parsed && typeof parsed === 'object' && !Array.isArray(parsed)
                  ? (parsed as Record<string, unknown>)
                  : { _value: parsed };
            } catch {
              input = { _rawInvalid: trimmed.slice(0, 200) };
            }
          }
          blocks.push({
            id: tc.id,
            input,
            name: tc.name,
            type: 'tool_use',
          });
        }
      }
      if (blocks.length > 0) {
        rawTurns.push({ content: blocks, role: 'assistant' });
      }
      continue;
    }
    if (msg.role === 'tool') {
      rawTurns.push({
        content: [
          {
            content: msg.content,
            is_error: Boolean(msg.toolError),
            tool_use_id: msg.toolCallId ?? '',
            type: 'tool_result',
          },
        ],
        role: 'user',
      });
    }
  }

  // Anthropic 要求连续同角色消息合并
  const merged: Array<{ content: unknown[]; role: 'assistant' | 'user' }> = [];
  for (const turn of rawTurns) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === turn.role) {
      prev.content.push(...turn.content);
    } else {
      merged.push({ content: [...turn.content], role: turn.role });
    }
  }

  return {
    messages: merged,
    system: systemParts.join('\n\n') || undefined,
  };
}

export const anthropicAdapter: ProviderAdapter = {
  protocol: 'anthropic-messages',

  async *streamChat(
    request: ProviderChatRequest,
  ): AsyncGenerator<ProviderStreamEvent> {
    const { headers, url } = buildProviderFetchRequest(
      request.provider,
      '/messages',
      {
        'Content-Type': 'application/json',
        ...buildAnthropicHeaders(request.provider),
      },
    );

    const { messages, system } = toAnthropicMessages(request.messages);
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
    const effectiveMaxTokens =
      resolveRequestMaxTokens(
        request.provider.id,
        request.model,
        desiredMaxTokens,
      ) ?? desiredMaxTokens;
    const body: Record<string, unknown> = {
      max_tokens: effectiveMaxTokens,
      messages,
      model: request.model,
      stream: true,
    };
    if (system) body.system = system;
    if (request.temperature !== undefined) {
      body.temperature = request.temperature;
    }
    const thinkingProfile = resolveThinkingProfile(
      request.provider,
      request.model,
      modelMeta?.capabilities,
    );
    const injectedThinking =
      request.thinkingEnabled === undefined
        ? false
        : applyThinkingControl(body, thinkingProfile, request.thinkingEnabled, {
            maxTokens: effectiveMaxTokens,
          });
    applyMaxTokensToBody(
      body,
      'max_tokens',
      typeof body.max_tokens === 'number'
        ? body.max_tokens
        : effectiveMaxTokens,
    );
    if (request.tools && request.tools.length > 0) {
      body.tools = request.tools.map((tool) => ({
        description: tool.description,
        input_schema: tool.parameters,
        name: tool.name,
      }));
    }

    const res = await fetchWithMaxTokensFallback({
      body,
      field: 'max_tokens',
      modelId: request.model,
      providerId: request.provider.id,
      requestedMaxTokens:
        typeof body.max_tokens === 'number'
          ? body.max_tokens
          : effectiveMaxTokens,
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

    const toolBlocks = new Map<
      number,
      { id: string; inputJson: string; name: string }
    >();
    let inputTokens = 0;
    let outputTokens = 0;
    let cachedTokens = 0;
    let finishReason: string | undefined;

    for await (const evt of parseSseStream(res.body)) {
      let data: Record<string, any>;
      try {
        data = JSON.parse(evt.data) as Record<string, any>;
      } catch {
        continue;
      }
      const eventType = evt.event ?? data.type;

      if (eventType === 'message_start') {
        inputTokens = Number(data.message?.usage?.input_tokens ?? 0);
        if (data.message?.usage?.cache_read_input_tokens !== undefined) {
          cachedTokens = Number(data.message.usage.cache_read_input_tokens);
        }
      } else if (
        eventType === 'content_block_start' &&
        data.content_block?.type === 'tool_use'
      ) {
        toolBlocks.set(Number(data.index ?? 0), {
          id: String(data.content_block.id ?? ''),
          inputJson: '',
          name: String(data.content_block.name ?? ''),
        });
      } else
        switch (eventType) {
          case 'content_block_delta': {
            const delta = data.delta;
            if (
              delta?.type === 'text_delta' &&
              typeof delta.text === 'string'
            ) {
              yield { delta: delta.text, type: 'text_delta' };
            } else if (
              delta?.type === 'thinking_delta' &&
              typeof delta.thinking === 'string'
            ) {
              yield { delta: delta.thinking, type: 'reasoning_delta' };
            } else if (
              delta?.type === 'input_json_delta' &&
              typeof delta.partial_json === 'string'
            ) {
              const block = toolBlocks.get(Number(data.index ?? 0));
              if (block) block.inputJson += delta.partial_json;
            }

            break;
          }
          case 'content_block_stop': {
            const index = Number(data.index ?? 0);
            const block = toolBlocks.get(index);
            if (block && block.name) {
              yield {
                toolCall: {
                  arguments: block.inputJson || '{}',
                  id: block.id || `toolu_${Date.now()}_${index}`,
                  name: block.name,
                },
                type: 'tool_call',
              };
              toolBlocks.delete(index);
            }

            break;
          }
          case 'message_delta': {
            if (data.usage?.output_tokens !== undefined) {
              outputTokens = Number(data.usage.output_tokens);
            }
            if (data.usage?.cache_read_input_tokens !== undefined) {
              cachedTokens = Number(data.usage.cache_read_input_tokens);
            }
            if (typeof data.delta?.stop_reason === 'string') {
              finishReason = data.delta.stop_reason;
            }

            break;
          }
          // No default
        }
    }

    if (inputTokens > 0 || outputTokens > 0 || cachedTokens > 0) {
      yield {
        type: 'usage',
        usage: {
          cachedTokens,
          completionTokens: outputTokens,
          promptTokens: inputTokens,
          totalTokens: inputTokens + outputTokens,
        },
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
      buildAnthropicHeaders(provider),
    );
    const res = await fetch(url, { headers, method: 'GET', signal });
    if (!res.ok) {
      await throwForBadResponse(res, provider.apiKey ? [provider.apiKey] : []);
    }
    const payload = (await res.json()) as Record<string, any>;
    const rawList: any[] = Array.isArray(payload?.data) ? payload.data : [];
    return rawList
      .filter((item) => item?.id)
      .map((item) => {
        const limits = inferModelLimits(String(item.id));
        return normalizeDiscoveredModel(
          {
            id: String(item.id),
            name: String(item.display_name ?? item.id),
          },
          {
            contextWindow: limits.contextWindow,
            maxOutputTokens: limits.maxOutputTokens,
            supportsTools: true,
            supportsVision: true,
          },
        );
      });
  },
};
