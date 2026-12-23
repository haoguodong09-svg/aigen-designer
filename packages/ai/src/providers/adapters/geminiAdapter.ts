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

function buildGeminiHeaders(
  provider: AiProviderConfig,
): Record<string, string> {
  const key = provider.apiKey?.trim();
  if (!key) return {};
  return { 'x-goog-api-key': key };
}

function toGeminiContents(messages: CanonicalMessage[]) {
  const systemTexts: string[] = [];
  const contents: Array<{ parts: unknown[]; role: 'model' | 'user' }> = [];

  for (const msg of messages) {
    if (msg.role === 'system') {
      if (msg.content) systemTexts.push(msg.content);
      continue;
    }
    if (msg.role === 'user') {
      contents.push({
        parts: [{ text: msg.content }],
        role: 'user',
      });
      continue;
    }
    if (msg.role === 'assistant') {
      const parts: unknown[] = [];
      if (msg.content) parts.push({ text: msg.content });
      if (msg.toolCalls) {
        for (const tc of msg.toolCalls) {
          let args: Record<string, unknown> = {};
          try {
            args = JSON.parse(tc.arguments || '{}') as Record<string, unknown>;
          } catch {
            args = {};
          }
          parts.push({
            functionCall: { args, name: tc.name },
          });
        }
      }
      if (parts.length > 0) contents.push({ parts, role: 'model' });
      continue;
    }
    if (msg.role === 'tool') {
      let responsePayload: Record<string, unknown>;
      try {
        const parsed = JSON.parse(msg.content);
        responsePayload =
          parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : { result: parsed };
      } catch {
        responsePayload = { result: msg.content };
      }
      const part = {
        functionResponse: {
          name: msg.toolName ?? 'tool',
          response: responsePayload,
        },
      };
      const prev = contents[contents.length - 1];
      const prevHasFunctionResponse =
        prev?.role === 'user' &&
        prev.parts.some(
          (p) => typeof p === 'object' && p !== null && 'functionResponse' in p,
        );
      if (prevHasFunctionResponse) {
        prev.parts.push(part);
      } else {
        contents.push({
          parts: [part],
          role: 'user',
        });
      }
    }
  }

  return {
    contents,
    systemInstruction:
      systemTexts.length > 0
        ? { parts: [{ text: systemTexts.join('\n\n') }] }
        : undefined,
  };
}

export const geminiAdapter: ProviderAdapter = {
  protocol: 'google-gemini',

  async *streamChat(
    request: ProviderChatRequest,
  ): AsyncGenerator<ProviderStreamEvent> {
    const cleanModel = request.model.replace(/^models\//, '');
    const { headers, url } = buildProviderFetchRequest(
      request.provider,
      `/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`,
      {
        'Content-Type': 'application/json',
        ...buildGeminiHeaders(request.provider),
      },
    );

    const { contents, systemInstruction } = toGeminiContents(request.messages);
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
    const generationConfig: Record<string, unknown> = {};
    if (request.temperature !== undefined) {
      generationConfig.temperature = request.temperature;
    }
    if (request.jsonMode) {
      generationConfig.responseMimeType = 'application/json';
    }
    const body: Record<string, unknown> = {
      contents,
      ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
    };
    applyMaxTokensToBody(body, 'gemini_max_output_tokens', effectiveMaxTokens);
    const thinkingProfile = resolveThinkingProfile(
      request.provider,
      request.model,
      modelMeta?.capabilities,
    );
    const injectedThinking =
      request.thinkingEnabled === undefined
        ? false
        : applyThinkingControl(body, thinkingProfile, request.thinkingEnabled);
    if (systemInstruction) body.systemInstruction = systemInstruction;
    if (request.tools && request.tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: request.tools.map((tool) => ({
            description: tool.description,
            name: tool.name,
            parameters: tool.parameters,
          })),
        },
      ];
    }

    const res = await fetchWithMaxTokensFallback({
      body,
      field: 'gemini_max_output_tokens',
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

    let callSeq = 0;
    let finishReason: string | undefined;

    for await (const evt of parseSseStream(res.body)) {
      if (evt.data === '[DONE]') break;
      let payload: Record<string, any>;
      try {
        payload = JSON.parse(evt.data) as Record<string, any>;
      } catch {
        continue;
      }

      const candidate = payload.candidates?.[0];
      if (typeof candidate?.finishReason === 'string') {
        finishReason = candidate.finishReason;
      }
      const parts: any[] = Array.isArray(candidate?.content?.parts)
        ? candidate.content.parts
        : [];
      for (const part of parts) {
        if (typeof part.text === 'string' && part.text) {
          yield {
            delta: part.text,
            type: part.thought ? 'reasoning_delta' : 'text_delta',
          };
        }
        if (part.functionCall?.name) {
          callSeq += 1;
          yield {
            toolCall: {
              arguments: JSON.stringify(part.functionCall.args ?? {}),
              id: `gemini_call_${Date.now()}_${callSeq}`,
              name: String(part.functionCall.name),
            },
            type: 'tool_call',
          };
        }
      }

      if (payload.usageMetadata) {
        const um = payload.usageMetadata;
        const promptTokens = Number(um.promptTokenCount ?? 0);
        const completionTokens = Number(um.candidatesTokenCount ?? 0);
        yield {
          type: 'usage',
          usage: {
            cachedTokens: Number(um.cachedContentTokenCount ?? 0),
            completionTokens,
            promptTokens,
            reasoningTokens: Number(um.thoughtsTokenCount ?? 0),
            totalTokens: Number(
              um.totalTokenCount ?? promptTokens + completionTokens,
            ),
          },
        };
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
      buildGeminiHeaders(provider),
    );
    const res = await fetch(url, { headers, method: 'GET', signal });
    if (!res.ok) {
      await throwForBadResponse(res, provider.apiKey ? [provider.apiKey] : []);
    }
    const payload = (await res.json()) as Record<string, any>;
    const rawList: any[] = Array.isArray(payload?.models) ? payload.models : [];
    const models: DiscoveredModel[] = [];

    for (const item of rawList) {
      const methods: string[] = Array.isArray(item?.supportedGenerationMethods)
        ? item.supportedGenerationMethods
        : [];
      if (methods.length > 0 && !methods.includes('generateContent')) continue;
      const rawName = String(item?.name ?? '').trim();
      const id = rawName.replace(/^models\//, '');
      if (!id || !isChatCapableModelId(id)) continue;
      models.push(
        normalizeDiscoveredModel(
          {
            description:
              typeof item?.description === 'string'
                ? item.description
                : undefined,
            id,
            name: String(item?.displayName ?? id),
          },
          {
            contextWindow:
              typeof item?.inputTokenLimit === 'number'
                ? item.inputTokenLimit
                : 1_048_576,
            description:
              typeof item?.description === 'string'
                ? item.description
                : undefined,
            maxOutputTokens:
              typeof item?.outputTokenLimit === 'number'
                ? item.outputTokenLimit
                : undefined,
          },
        ),
      );
    }

    return models.sort((a, b) => a.id.localeCompare(b.id));
  },
};
