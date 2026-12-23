import type { AiProviderConfig } from '@aigen-designer/types';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  classifyProviderError,
  clearMaxTokensFallbackCache,
  getCachedEffectiveMaxTokens,
  isContextOverflowError,
  isRetryableProviderError,
  resolveSafeMaxOutputTokens,
} from './modelLimits';
import { createDefaultProviderRegistry } from './registry';
import { ProviderHttpError } from './types';

function makeStreamResponse(chunks: string[], status = 200) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) {
        controller.enqueue(encoder.encode(c));
      }
      controller.close();
    },
  });
  return new Response(stream, { status });
}

function makeProvider(overrides: Partial<AiProviderConfig>): AiProviderConfig {
  return {
    apiKey: 'sk-test-secret-00001',
    baseUrl: 'https://example.com/v1',
    enabled: true,
    fetchedModels: [],
    id: 'p1',
    model: 'test-model',
    name: 'Test',
    protocol: 'openai-chat',
    useProxy: false,
    ...overrides,
  };
}

describe('providerParity: modelLimits error classification & safe max output', () => {
  it('classifies context overflow errors across OpenAI, DeepSeek, Anthropic, Gemini, and Ollama', () => {
    const cases: unknown[] = [
      new ProviderHttpError(
        "HTTP 400: This model's maximum context length is 128000 tokens. However, you requested 130000 tokens.",
        400,
        'context_length_exceeded',
      ),
      new ProviderHttpError(
        'HTTP 400: prompt is too long: 210000 tokens > 200000 maximum',
        400,
      ),
      new ProviderHttpError(
        'HTTP 400: The input token count (1050000) exceeds the maximum number of tokens allowed (1048576).',
        400,
      ),
      new ProviderHttpError(
        'HTTP 400: input length exceeds max context length',
        400,
      ),
      new ProviderHttpError('HTTP 400: Request too large for model', 400),
      new ProviderHttpError('HTTP 413: token count exceeds limit', 413),
      new Error('prompt too long; exceeded max context length'),
    ];

    for (const err of cases) {
      const classified = classifyProviderError(err);
      expect(classified.kind).toBe('context_overflow');
      expect(isContextOverflowError(err)).toBe(true);
      expect(isRetryableProviderError(err)).toBe(false);
    }
  });

  it('classifies rate_limit, transient, max_tokens, auth, abort, and other errors accurately', () => {
    expect(
      classifyProviderError(
        new ProviderHttpError('HTTP 429: Rate limit exceeded', 429),
      ),
    ).toEqual({ kind: 'rate_limit', status: 429 });
    expect(
      isRetryableProviderError(
        new ProviderHttpError('HTTP 429: Too many requests', 429),
      ),
    ).toBe(true);

    for (const status of [500, 502, 503, 504, 529]) {
      const err = new ProviderHttpError(
        `HTTP ${status}: Upstream error`,
        status,
      );
      expect(classifyProviderError(err).kind).toBe('transient');
      expect(isRetryableProviderError(err)).toBe(true);
    }

    expect(classifyProviderError(new TypeError('fetch failed')).kind).toBe(
      'transient',
    );
    expect(
      classifyProviderError(
        Object.assign(new Error('socket reset'), { code: 'ECONNRESET' }),
      ).kind,
    ).toBe('transient');
    expect(
      classifyProviderError(new Error('Request timed out after 30s')).kind,
    ).toBe('transient');

    expect(
      classifyProviderError(
        new ProviderHttpError(
          'HTTP 400: max_tokens must be less than or equal to 8192',
          400,
        ),
      ).kind,
    ).toBe('max_tokens');

    expect(
      classifyProviderError(
        new ProviderHttpError('HTTP 401: Invalid API key', 401),
      ).kind,
    ).toBe('auth');
    expect(
      classifyProviderError(
        new ProviderHttpError('HTTP 400: bad key provided', 400),
      ).kind,
    ).toBe('auth');

    const abortErr = Object.assign(new Error('The operation was aborted.'), {
      name: 'AbortError',
    });
    expect(classifyProviderError(abortErr).kind).toBe('other');
    expect(isRetryableProviderError(abortErr)).toBe(false);
  });

  it('parses Retry-After from headers, numeric seconds, HTTP dates, and error messages', () => {
    const withHeaders = {
      headers: new Headers({ 'Retry-After': '3' }),
      message: 'HTTP 429: Rate limit reached',
      status: 429,
    };
    expect(classifyProviderError(withHeaders)).toEqual({
      kind: 'rate_limit',
      retryAfterMs: 3000,
      status: 429,
    });

    const futureDate = new Date(Date.now() + 5000).toUTCString();
    const withDateHeader = {
      headers: { 'retry-after': futureDate },
      message: 'Service unavailable',
      status: 503,
    };
    const dateResult = classifyProviderError(withDateHeader);
    expect(dateResult.kind).toBe('transient');
    expect(dateResult.retryAfterMs).toBeGreaterThan(0);
    expect(dateResult.retryAfterMs).toBeLessThanOrEqual(6000);

    const inlineMs = new ProviderHttpError(
      'HTTP 429: Rate limit hit. Please try again in 750ms.',
      429,
    );
    expect(classifyProviderError(inlineMs).retryAfterMs).toBe(750);

    const inlineSec = new ProviderHttpError(
      'HTTP 429: Quota exceeded, retry after 2.5s',
      429,
    );
    expect(classifyProviderError(inlineSec).retryAfterMs).toBe(2500);
  });

  it('clamps resolveSafeMaxOutputTokens sensibly across 4K, 8K, 128K/64K, 1M, and tiny windows', () => {
    expect(
      resolveSafeMaxOutputTokens({ contextWindow: 400, maxOutputTokens: 500 }),
    ).toBe(256);
    expect(resolveSafeMaxOutputTokens({ contextWindow: 4096 })).toBe(1024);
    expect(
      resolveSafeMaxOutputTokens({
        contextWindow: 4096,
        maxOutputTokens: 4096,
      }),
    ).toBe(2048);
    expect(resolveSafeMaxOutputTokens({ contextWindow: 8192 })).toBe(2048);
    expect(
      resolveSafeMaxOutputTokens({
        contextWindow: 8192,
        maxOutputTokens: 8192,
      }),
    ).toBe(4096);
    expect(
      resolveSafeMaxOutputTokens({
        contextWindow: 128_000,
        maxOutputTokens: 64_000,
      }),
    ).toBe(64_000);
    expect(
      resolveSafeMaxOutputTokens({
        contextWindow: 128_000,
        maxOutputTokens: 100_000,
      }),
    ).toBe(64_000);
    expect(
      resolveSafeMaxOutputTokens({
        contextWindow: 1_048_576,
        maxOutputTokens: 65_536,
      }),
    ).toBe(65_536);
    expect(resolveSafeMaxOutputTokens({ contextWindow: 1_048_576 })).toBe(8192);
  });
});

describe('providerParity: adapter fixes', () => {
  beforeEach(() => {
    clearMaxTokensFallbackCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('openai-chat preserves stream_options when stripping thinking/reasoning_content and caches max_tokens fallback', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { message: 'Invalid request parameters.' },
          }),
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { message: 'Invalid request parameters.' },
          }),
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(makeStreamResponse(['data: [DONE]\n\n']))
      .mockResolvedValueOnce(makeStreamResponse(['data: [DONE]\n\n']));

    const provider = makeProvider({
      id: 'ds_parity',
      presetId: 'deepseek',
      protocol: 'openai-chat',
    });

    for await (const _e of createDefaultProviderRegistry()
      .get('openai-chat')
      .streamChat({
        maxTokens: 32_768,
        messages: [
          { content: 'hi', createdAt: 1, id: 'u1', role: 'user' },
          {
            content: '',
            createdAt: 2,
            id: 'a1',
            reasoningContent: 'r',
            role: 'assistant',
            toolCalls: [{ arguments: '{}', id: 'tc1', name: 'get_vars' }],
          },
          {
            content: '{}',
            createdAt: 3,
            id: 't1',
            role: 'tool',
            toolCallId: 'tc1',
          },
        ],
        model: 'DeepSeek-V4.1-Flash',
        provider,
        thinkingEnabled: true,
      })) {
      // consume
    }

    expect(fetchSpy).toHaveBeenCalledTimes(3);
    const body1 = JSON.parse(String(fetchSpy.mock.calls[1][1]?.body));
    expect(body1.stream_options).toEqual({ include_usage: true });
    expect(body1.thinking).toBeUndefined();
    expect(
      body1.messages.find(
        (m: Record<string, unknown>) => m.role === 'assistant',
      ).reasoning_content,
    ).toBeUndefined();

    const body2 = JSON.parse(String(fetchSpy.mock.calls[2][1]?.body));
    expect(body2.max_tokens).toBe(8192);
    expect(body2.stream_options).toEqual({ include_usage: true });
    expect(
      getCachedEffectiveMaxTokens('ds_parity', 'DeepSeek-V4.1-Flash'),
    ).toBe(8192);

    // Subsequent turn reuses cached 8192 without failing 400
    for await (const _e of createDefaultProviderRegistry()
      .get('openai-chat')
      .streamChat({
        maxTokens: 32_768,
        messages: [{ content: 'next', createdAt: 4, id: 'u2', role: 'user' }],
        model: 'DeepSeek-V4.1-Flash',
        provider,
      })) {
      // consume
    }
    const body3 = JSON.parse(String(fetchSpy.mock.calls[3][1]?.body));
    expect(body3.max_tokens).toBe(8192);
  });

  it('openai-chat strips stream_options only when error explicitly mentions stream_options', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { message: 'Unknown parameter: stream_options' },
          }),
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(makeStreamResponse(['data: [DONE]\n\n']));

    for await (const _e of createDefaultProviderRegistry()
      .get('openai-chat')
      .streamChat({
        messages: [{ content: 'hi', createdAt: 1, id: 'u1', role: 'user' }],
        model: 'gpt-4o',
        provider: makeProvider({ presetId: 'openai', protocol: 'openai-chat' }),
      })) {
      // consume
    }

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const retryBody = JSON.parse(String(fetchSpy.mock.calls[1][1]?.body));
    expect(retryBody.stream_options).toBeUndefined();
  });

  it('openai-chat does not enter generic 400 ladder for context overflow errors', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: 'invalid_request_error',
            message: 'maximum context length is 128000 tokens',
          },
        }),
        { status: 400 },
      ),
    );

    await expect(async () => {
      for await (const _e of createDefaultProviderRegistry()
        .get('openai-chat')
        .streamChat({
          messages: [{ content: 'huge', createdAt: 1, id: 'u1', role: 'user' }],
          model: 'DeepSeek-V4.1-Flash',
          provider: makeProvider({
            presetId: 'deepseek',
            protocol: 'openai-chat',
          }),
          thinkingEnabled: true,
        })) {
        // consume
      }
    }).rejects.toSatisfy((err: unknown) => isContextOverflowError(err));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('anthropic-messages captures cachedTokens and preserves invalid tool argument JSON', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        makeStreamResponse([
          'event: message_start\ndata: {"message":{"usage":{"input_tokens":100,"cache_read_input_tokens":60}}}\n\n',
          'event: message_delta\ndata: {"delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":20,"cache_read_input_tokens":64}}\n\n',
        ]),
      );

    const events = [];
    for await (const evt of createDefaultProviderRegistry()
      .get('anthropic-messages')
      .streamChat({
        messages: [
          { content: 'hi', createdAt: 1, id: 'u1', role: 'user' },
          {
            content: '',
            createdAt: 2,
            id: 'a1',
            role: 'assistant',
            toolCalls: [
              { arguments: '{"broken":1', id: 'tu_bad', name: 'patch_node' },
              { arguments: '[1,2]', id: 'tu_arr', name: 'list_nodes' },
            ],
          },
          {
            content: 'err',
            createdAt: 3,
            id: 't1',
            role: 'tool',
            toolCallId: 'tu_bad',
          },
          {
            content: 'ok',
            createdAt: 4,
            id: 't2',
            role: 'tool',
            toolCallId: 'tu_arr',
          },
        ],
        model: 'claude-sonnet-4-20250514',
        provider: makeProvider({ protocol: 'anthropic-messages' }),
      })) {
      events.push(evt);
    }

    const reqBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    const asstContent = reqBody.messages[1].content;
    expect(asstContent[0].input).toEqual({ _rawInvalid: '{"broken":1' });
    expect(asstContent[1].input).toEqual({ _value: [1, 2] });
    expect(events).toContainEqual({
      type: 'usage',
      usage: {
        cachedTokens: 64,
        completionTokens: 20,
        promptTokens: 100,
        totalTokens: 120,
      },
    });
  });

  it('gemini captures cachedContentTokenCount and merges consecutive functionResponse parts', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        makeStreamResponse([
          'data: {"candidates":[{"content":{"parts":[{"text":"done"}]}}],"usageMetadata":{"promptTokenCount":50,"candidatesTokenCount":10,"cachedContentTokenCount":30,"thoughtsTokenCount":5,"totalTokenCount":60}}\n\n',
        ]),
      );

    const events = [];
    for await (const evt of createDefaultProviderRegistry()
      .get('google-gemini')
      .streamChat({
        messages: [
          { content: 'hi', createdAt: 1, id: 'u1', role: 'user' },
          {
            content: '',
            createdAt: 2,
            id: 'a1',
            role: 'assistant',
            toolCalls: [
              { arguments: '{}', id: 'c1', name: 'tool_a' },
              { arguments: '{}', id: 'c2', name: 'tool_b' },
            ],
          },
          {
            content: '{"a":1}',
            createdAt: 3,
            id: 't1',
            role: 'tool',
            toolCallId: 'c1',
            toolName: 'tool_a',
          },
          {
            content: '{"b":2}',
            createdAt: 4,
            id: 't2',
            role: 'tool',
            toolCallId: 'c2',
            toolName: 'tool_b',
          },
        ],
        model: 'gemini-2.5-pro',
        provider: makeProvider({ protocol: 'google-gemini' }),
      })) {
      events.push(evt);
    }

    const reqBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    // user, model, merged single user with 2 functionResponse parts
    expect(reqBody.contents).toHaveLength(3);
    expect(reqBody.contents[2].role).toBe('user');
    expect(reqBody.contents[2].parts).toHaveLength(2);
    expect(reqBody.contents[2].parts[0].functionResponse.name).toBe('tool_a');
    expect(reqBody.contents[2].parts[1].functionResponse.name).toBe('tool_b');
    expect(events).toContainEqual({
      type: 'usage',
      usage: {
        cachedTokens: 30,
        completionTokens: 10,
        promptTokens: 50,
        reasoningTokens: 5,
        totalTokens: 60,
      },
    });
  });

  it('openai-responses captures cachedTokens and reasoningTokens', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeStreamResponse([
        'event: response.completed\ndata: {"response":{"usage":{"input_tokens":80,"output_tokens":40,"total_tokens":120,"input_tokens_details":{"cached_tokens":50},"output_tokens_details":{"reasoning_tokens":15}}}}\n\n',
      ]),
    );

    const events = [];
    for await (const evt of createDefaultProviderRegistry()
      .get('openai-responses')
      .streamChat({
        messages: [{ content: 'hi', createdAt: 1, id: 'u1', role: 'user' }],
        model: 'gpt-5',
        provider: makeProvider({ protocol: 'openai-responses' }),
      })) {
      events.push(evt);
    }

    expect(events).toContainEqual({
      type: 'usage',
      usage: {
        cachedTokens: 50,
        completionTokens: 40,
        promptTokens: 80,
        reasoningTokens: 15,
        totalTokens: 120,
      },
    });
  });

  it('ollama-native preserves toolCallId/toolName and passes options.num_ctx from contextWindow', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        makeStreamResponse(['{"message":{"content":"ok"},"done":true}\n']),
      );

    for await (const _e of createDefaultProviderRegistry()
      .get('ollama-native')
      .streamChat({
        messages: [
          { content: 'hi', createdAt: 1, id: 'u1', role: 'user' },
          {
            content: '',
            createdAt: 2,
            id: 'a1',
            role: 'assistant',
            toolCalls: [
              { arguments: '{"x":1}', id: 'call_42', name: 'get_vars' },
            ],
          },
          {
            content: '{"ok":true}',
            createdAt: 3,
            id: 't1',
            role: 'tool',
            toolCallId: 'call_42',
            toolName: 'get_vars',
          },
        ],
        model: 'qwen3:8b',
        provider: makeProvider({
          apiKey: undefined,
          baseUrl: 'http://localhost:11434',
          fetchedModels: [
            {
              capabilities: {
                contextWindow: 32_768,
                jsonOutput: true,
                maxOutputTokens: 8192,
                thinking: true,
                toolCalling: true,
                vision: false,
              },
              id: 'qwen3:8b',
              name: 'qwen3:8b',
            },
          ],
          protocol: 'ollama-native',
        }),
      })) {
      // consume
    }

    const reqBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(reqBody.options.num_ctx).toBe(32_768);
    expect(reqBody.messages[1].tool_calls[0].id).toBe('call_42');
    expect(reqBody.messages[2]).toEqual({
      content: '{"ok":true}',
      role: 'tool',
      tool_call_id: 'call_42',
      tool_name: 'get_vars',
    });
  });
});
