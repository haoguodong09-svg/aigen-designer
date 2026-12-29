import type { AiProviderConfig } from '@aigen-designer/types';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { inferModelCapabilities } from './modelDiscovery';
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

describe('provider adapters', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('openai-chat 正确聚合分片 tool_calls、reasoning 与 usage', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeStreamResponse([
        'data: {"choices":[{"delta":{"reasoning_content":"思考中"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"你好"}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"add_","arguments":"{\\"a\\":"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"node","arguments":"1}"}}]},"finish_reason":"tool_calls"}]}\n\n',
        'data: {"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}\n\n',
        'data: [DONE]\n\n',
      ]),
    );

    const events = [];
    for await (const evt of createDefaultProviderRegistry()
      .get('openai-chat')
      .streamChat({
        messages: [{ content: 'hi', createdAt: 1, id: '1', role: 'user' }],
        model: 'deepseek-chat',
        provider: makeProvider({ protocol: 'openai-chat' }),
      })) {
      events.push(evt);
    }

    expect(events).toContainEqual({ delta: '思考中', type: 'reasoning_delta' });
    expect(events).toContainEqual({ delta: '你好', type: 'text_delta' });
    expect(events).toContainEqual({
      toolCall: { arguments: '{"a":1}', id: 'c1', name: 'add_node' },
      type: 'tool_call',
    });
    expect(events).toContainEqual({
      type: 'usage',
      usage: {
        cachedTokens: 0,
        completionTokens: 5,
        promptTokens: 10,
        reasoningTokens: 0,
        totalTokens: 15,
      },
    });
  });

  it('openai-chat listModels 自动发现并过滤非对话模型', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            { id: 'deepseek-chat', owned_by: 'deepseek' },
            { id: 'deepseek-reasoner', owned_by: 'deepseek' },
            { id: 'text-embedding-3-small', owned_by: 'openai' },
          ],
        }),
        { status: 200 },
      ),
    );
    const models = await createDefaultProviderRegistry().discoverModels(
      makeProvider({ protocol: 'openai-chat' }),
    );
    expect(models.map((m) => m.id)).toEqual([
      'deepseek-chat',
      'deepseek-reasoner',
    ]);
    expect(models[1].capabilities.thinking).toBe(true);
    expect(models[1].capabilities.toolCalling).toBe(false);
  });

  it('openai-responses 解析文本、思考与函数调用事件', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeStreamResponse([
        'event: response.reasoning_summary_text.delta\ndata: {"delta":"规划"}\n\n',
        'event: response.output_text.delta\ndata: {"delta":"完成"}\n\n',
        'event: response.output_item.added\ndata: {"item":{"id":"item1","call_id":"call1","type":"function_call","name":"get_vars","arguments":""}}\n\n',
        'event: response.function_call_arguments.delta\ndata: {"item_id":"item1","delta":"{}"}\n\n',
        'event: response.output_item.done\ndata: {"item":{"id":"item1","call_id":"call1","type":"function_call","name":"get_vars","arguments":"{}"}}\n\n',
      ]),
    );

    const events = [];
    for await (const evt of createDefaultProviderRegistry()
      .get('openai-responses')
      .streamChat({
        messages: [{ content: 'hi', createdAt: 1, id: '1', role: 'user' }],
        model: 'gpt-5',
        provider: makeProvider({ protocol: 'openai-responses' }),
      })) {
      events.push(evt);
    }

    expect(events).toContainEqual({ delta: '规划', type: 'reasoning_delta' });
    expect(events).toContainEqual({ delta: '完成', type: 'text_delta' });
    expect(events).toContainEqual({
      toolCall: { arguments: '{}', id: 'call1', name: 'get_vars' },
      type: 'tool_call',
    });
  });

  it('anthropic-messages 正确解析 tool_use / thinking 并合并连续 user 消息', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        makeStreamResponse([
          'event: message_start\ndata: {"message":{"usage":{"input_tokens":12}}}\n\n',
          'event: content_block_delta\ndata: {"index":0,"delta":{"type":"thinking_delta","thinking":"想一想"}}\n\n',
          'event: content_block_start\ndata: {"index":1,"content_block":{"type":"tool_use","id":"tu1","name":"get_page_overview"}}\n\n',
          'event: content_block_delta\ndata: {"index":1,"delta":{"type":"input_json_delta","partial_json":"{}"}}\n\n',
          'event: content_block_stop\ndata: {"index":1}\n\n',
          'event: message_delta\ndata: {"delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":8}}\n\n',
        ]),
      );

    const events = [];
    for await (const evt of createDefaultProviderRegistry()
      .get('anthropic-messages')
      .streamChat({
        messages: [
          { content: 'sys', createdAt: 1, id: 's', role: 'system' },
          { content: 'hello', createdAt: 2, id: 'u1', role: 'user' },
          {
            content: 'ok',
            createdAt: 3,
            id: 't1',
            role: 'tool',
            toolCallId: 'tu0',
          },
        ],
        model: 'claude-3-7-sonnet',
        provider: makeProvider({ protocol: 'anthropic-messages' }),
      })) {
      events.push(evt);
    }

    const reqBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(reqBody.system).toBe('sys');
    expect(reqBody.messages).toHaveLength(1);
    expect(reqBody.messages[0].content).toHaveLength(2);
    expect(events).toContainEqual({ delta: '想一想', type: 'reasoning_delta' });
    expect(events).toContainEqual({
      toolCall: { arguments: '{}', id: 'tu1', name: 'get_page_overview' },
      type: 'tool_call',
    });
  });

  it('google-gemini 解析 thought / text / functionCall 与模型发现', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            models: [
              {
                displayName: 'Gemini 2.5 Pro',
                name: 'models/gemini-2.5-pro',
                supportedGenerationMethods: ['generateContent'],
              },
              {
                name: 'models/text-embedding-004',
                supportedGenerationMethods: ['embedContent'],
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        makeStreamResponse([
          'data: {"candidates":[{"content":{"parts":[{"text":"推理","thought":true},{"text":"答案"},{"functionCall":{"name":"get_vars","args":{}}}]}}]}\n\n',
        ]),
      );

    const registry = createDefaultProviderRegistry();
    const models = await registry.discoverModels(
      makeProvider({ protocol: 'google-gemini' }),
    );
    expect(models.map((m) => m.id)).toEqual(['gemini-2.5-pro']);

    const events = [];
    for await (const evt of registry.get('google-gemini').streamChat({
      messages: [{ content: 'hi', createdAt: 1, id: '1', role: 'user' }],
      model: 'gemini-2.5-pro',
      provider: makeProvider({ protocol: 'google-gemini' }),
    })) {
      events.push(evt);
    }
    expect(events).toContainEqual({ delta: '推理', type: 'reasoning_delta' });
    expect(events).toContainEqual({ delta: '答案', type: 'text_delta' });
    expect(events.some((e) => e.type === 'tool_call')).toBe(true);
  });

  it('ollama-native 解析 /api/tags 与 /api/chat NDJSON 流', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            models: [{ details: { parameter_size: '8B' }, name: 'qwen3:8b' }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        makeStreamResponse([
          '{"message":{"content":"你好"},"done":false}\n',
          '{"message":{"tool_calls":[{"function":{"name":"get_vars","arguments":{}}}]},"done":true,"prompt_eval_count":9,"eval_count":4}\n',
        ]),
      );

    const registry = createDefaultProviderRegistry();
    const models = await registry.discoverModels(
      makeProvider({
        apiKey: undefined,
        baseUrl: 'http://localhost:11434',
        protocol: 'ollama-native',
      }),
    );
    expect(models[0].parameterSize).toBe('8B');

    const events = [];
    for await (const evt of registry.get('ollama-native').streamChat({
      messages: [{ content: 'hi', createdAt: 1, id: '1', role: 'user' }],
      model: 'qwen3:8b',
      provider: makeProvider({
        apiKey: undefined,
        baseUrl: 'http://localhost:11434',
        protocol: 'ollama-native',
      }),
    })) {
      events.push(evt);
    }
    expect(events).toContainEqual({ delta: '你好', type: 'text_delta' });
    expect(events.some((e) => e.type === 'tool_call')).toBe(true);
  });

  it('bUG-002 保护：保留上游 HTTP 400 错误详情并脱敏密钥', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: 'invalid_request_error',
            message: 'bad key sk-secret-leak-12345678',
          },
        }),
        { status: 400 },
      ),
    );

    await expect(async () => {
      for await (const _evt of createDefaultProviderRegistry()
        .get('openai-chat')
        .streamChat({
          messages: [{ content: 'hi', createdAt: 1, id: '1', role: 'user' }],
          model: 'deepseek-chat',
          provider: makeProvider({ protocol: 'openai-chat' }),
        })) {
        // consume
      }
    }).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(ProviderHttpError);
      const httpErr = err as ProviderHttpError;
      expect(httpErr.status).toBe(400);
      expect(httpErr.code).toBe('invalid_request_error');
      expect(httpErr.message).not.toContain('sk-secret-leak');
      return true;
    });
  });

  it('能力推断正确识别视觉/思考/工具模型', () => {
    const gpt = inferModelCapabilities('gpt-4o');
    expect(gpt.vision).toBe(true);
    expect(gpt.toolCalling).toBe(true);
    const r1 = inferModelCapabilities('deepseek-r1');
    expect(r1.thinking).toBe(true);
  });

  it('独立思考开关按 5 大协议显式发送开启/关闭参数，并支持 400 自动回退', async () => {
    const registry = createDefaultProviderRegistry();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    // 1. openai-chat 不支持思考的模型关闭时不携带 thinking 字段
    fetchSpy.mockResolvedValueOnce(makeStreamResponse(['data: [DONE]\n\n']));
    for await (const _e of registry.get('openai-chat').streamChat({
      messages: [{ content: 'hi', createdAt: 1, id: '1', role: 'user' }],
      model: 'gpt-4o-mini',
      provider: makeProvider({ presetId: 'openai', protocol: 'openai-chat' }),
      thinkingEnabled: false,
    })) {
      // consume
    }
    const offUnsupported = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(offUnsupported.thinking).toBeUndefined();
    expect(offUnsupported.enable_thinking).toBeUndefined();
    expect(offUnsupported.reasoning_effort).toBeUndefined();

    // 2. openai-chat (SCNet DeepSeek-V4.1) 关闭时显式发送 disabled
    fetchSpy.mockResolvedValueOnce(makeStreamResponse(['data: [DONE]\n\n']));
    for await (const _e of registry.get('openai-chat').streamChat({
      messages: [{ content: 'hi', createdAt: 1, id: '1', role: 'user' }],
      model: 'DeepSeek-V4.1-Flash-1214-Event',
      provider: makeProvider({ presetId: 'scnet', protocol: 'openai-chat' }),
      thinkingEnabled: false,
    })) {
      // consume
    }
    expect(
      JSON.parse(String(fetchSpy.mock.calls[1][1]?.body)).thinking,
    ).toEqual({ type: 'disabled' });

    // 3. openai-chat (dashscope qwen3) 开启/关闭显式透传 enable_thinking
    fetchSpy.mockResolvedValueOnce(makeStreamResponse(['data: [DONE]\n\n']));
    for await (const _e of registry.get('openai-chat').streamChat({
      messages: [{ content: 'hi', createdAt: 1, id: '1', role: 'user' }],
      model: 'qwen3-max',
      provider: makeProvider({
        presetId: 'dashscope',
        protocol: 'openai-chat',
      }),
      thinkingEnabled: true,
    })) {
      // consume
    }
    expect(
      JSON.parse(String(fetchSpy.mock.calls[2][1]?.body)).enable_thinking,
    ).toBe(true);

    // 4. openai-responses (gpt-5)
    fetchSpy.mockResolvedValueOnce(makeStreamResponse(['data: [DONE]\n\n']));
    for await (const _e of registry.get('openai-responses').streamChat({
      messages: [{ content: 'hi', createdAt: 1, id: '1', role: 'user' }],
      model: 'gpt-5',
      provider: makeProvider({ protocol: 'openai-responses' }),
      thinkingEnabled: true,
    })) {
      // consume
    }
    expect(
      JSON.parse(String(fetchSpy.mock.calls[3][1]?.body)).reasoning,
    ).toEqual({ effort: 'medium', summary: 'auto' });

    // 5. anthropic-messages（移除 temperature 且保证 max_tokens > budget_tokens）
    fetchSpy.mockResolvedValueOnce(makeStreamResponse([]));
    for await (const _e of registry.get('anthropic-messages').streamChat({
      maxTokens: 1024,
      messages: [{ content: 'hi', createdAt: 1, id: '1', role: 'user' }],
      model: 'claude-3-7-sonnet',
      provider: makeProvider({ protocol: 'anthropic-messages' }),
      temperature: 0.3,
      thinkingEnabled: true,
    })) {
      // consume
    }
    const anthBody = JSON.parse(String(fetchSpy.mock.calls[4][1]?.body));
    expect(anthBody.temperature).toBeUndefined();
    expect(anthBody.thinking).toEqual({ budget_tokens: 1024, type: 'enabled' });
    expect(anthBody.max_tokens).toBeGreaterThan(
      anthBody.thinking.budget_tokens,
    );

    // 6. google-gemini (flash 可显式关闭)
    fetchSpy.mockResolvedValueOnce(makeStreamResponse(['data: [DONE]\n\n']));
    for await (const _e of registry.get('google-gemini').streamChat({
      messages: [{ content: 'hi', createdAt: 1, id: '1', role: 'user' }],
      model: 'gemini-2.5-flash',
      provider: makeProvider({ protocol: 'google-gemini' }),
      thinkingEnabled: false,
    })) {
      // consume
    }
    expect(
      JSON.parse(String(fetchSpy.mock.calls[5][1]?.body)).generationConfig
        .thinkingConfig,
    ).toEqual({ thinkingBudget: 0 });

    // 7. ollama-native (qwen3 显式关闭)
    fetchSpy.mockResolvedValueOnce(
      makeStreamResponse(['{"message":{"content":""},"done":true}\n']),
    );
    for await (const _e of registry.get('ollama-native').streamChat({
      messages: [{ content: 'hi', createdAt: 1, id: '1', role: 'user' }],
      model: 'qwen3:8b',
      provider: makeProvider({
        apiKey: undefined,
        baseUrl: 'http://localhost:11434',
        protocol: 'ollama-native',
      }),
      thinkingEnabled: false,
    })) {
      // consume
    }
    expect(JSON.parse(String(fetchSpy.mock.calls[6][1]?.body)).think).toBe(
      false,
    );

    // 8. 自定义网关返回 HTTP 400 thinking 参数不支持时自动剥离并重试 1 次
    fetchSpy
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { message: 'Unknown parameter: thinking' },
          }),
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(makeStreamResponse(['data: [DONE]\n\n']));
    for await (const _e of registry.get('openai-chat').streamChat({
      messages: [{ content: 'hi', createdAt: 1, id: '1', role: 'user' }],
      model: 'glm-5-custom',
      provider: makeProvider({
        id: 'custom_gw',
        presetId: 'custom',
        protocol: 'openai-chat',
      }),
      thinkingEnabled: false,
    })) {
      // consume
    }
    expect(
      JSON.parse(String(fetchSpy.mock.calls[7][1]?.body)).thinking,
    ).toEqual({ type: 'disabled' });
    expect(
      JSON.parse(String(fetchSpy.mock.calls[8][1]?.body)).thinking,
    ).toBeUndefined();
  });

  it('代理模式下若传入独立 apiKey 仍透传规范化 Authorization 头', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makeStreamResponse(['data: [DONE]\n\n']));
    for await (const _e of createDefaultProviderRegistry()
      .get('openai-chat')
      .streamChat({
        messages: [{ content: 'hi', createdAt: 1, id: '1', role: 'user' }],
        model: 'DeepSeek-V4.1-Flash-1214-Event',
        provider: makeProvider({
          apiKey: '  Bearer sk-test-key-0001  ',
          proxyUrl: '/api/ai/proxy',
          useProxy: true,
        }),
      })) {
      // consume
    }
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('/api/ai/proxy');
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer sk-test-key-0001');
    expect(headers['X-AI-Protocol']).toBe('openai-chat');
  });

  it('deepSeek 思考模式下多轮 tool_calls 历史保留 reasoning_content 避免 HTTP 400', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makeStreamResponse(['data: [DONE]\n\n']));

    for await (const _e of createDefaultProviderRegistry()
      .get('openai-chat')
      .streamChat({
        messages: [
          { content: '生成订单列表', createdAt: 1, id: 'u1', role: 'user' },
          {
            content: '',
            createdAt: 2,
            id: 'a1',
            reasoningContent: '先查组件详情',
            role: 'assistant',
            toolCalls: [{ arguments: '{}', id: 'tc1', name: 'get_vars' }],
          },
          {
            content: '{"ok":true}',
            createdAt: 3,
            id: 't1',
            role: 'tool',
            toolCallId: 'tc1',
          },
        ],
        model: 'DeepSeek-V4.1-Flash-1214-Event',
        provider: makeProvider({
          id: 'deepseek',
          presetId: 'deepseek',
          protocol: 'openai-chat',
        }),
        thinkingEnabled: true,
      })) {
      // consume
    }

    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    const assistantMsg = body.messages.find(
      (m: Record<string, unknown>) => m.role === 'assistant',
    );
    expect(assistantMsg.reasoning_content).toBe('先查组件详情');
  });

  it('thinkingEnabled=false 不注入 reasoning_content，且通用 HTTP 400 Invalid request parameters 自动剥离恢复重试（REG-001）', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              message:
                'Invalid request parameters. Please check the request parameters.',
            },
          }),
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(makeStreamResponse(['data: [DONE]\n\n']));

    for await (const _e of createDefaultProviderRegistry()
      .get('openai-chat')
      .streamChat({
        messages: [
          { content: '生成客户列表', createdAt: 1, id: 'u1', role: 'user' },
          {
            content: '',
            createdAt: 2,
            id: 'a1',
            reasoningContent: '隐式思考片段',
            role: 'assistant',
            toolCalls: [{ arguments: '{"a":1', id: 'tc1', name: 'add_node' }],
          },
          {
            content: '{"ok":false}',
            createdAt: 3,
            id: 't1',
            role: 'tool',
            toolCallId: 'tc1',
          },
        ],
        model: 'DeepSeek-V4.1-Flash-1214-Event',
        provider: makeProvider({
          id: 'deepseek',
          presetId: 'deepseek',
          protocol: 'openai-chat',
        }),
        thinkingEnabled: false,
      })) {
      // consume
    }

    const firstBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    const firstAsst = firstBody.messages.find(
      (m: Record<string, unknown>) => m.role === 'assistant',
    );
    // thinking=false 时不应携带 reasoning_content，且非法截断 JSON 参数已被修复
    expect('reasoning_content' in firstAsst).toBe(false);
    expect(() =>
      JSON.parse(firstAsst.tool_calls[0].function.arguments),
    ).not.toThrow();

    // 第二次恢复请求已剥离 thinking，但保留 stream_options 并成功
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse(String(fetchSpy.mock.calls[1][1]?.body));
    expect(secondBody.thinking).toBeUndefined();
    expect(secondBody.stream_options).toEqual({ include_usage: true });
  });

  it('openai-chat 在收到 [DONE] 提前退出流时自动取消未读完的 ReadableStream 防止悬空连接', async () => {
    const encoder = new TextEncoder();
    const cancelSpy = vi.fn();
    let sentDone = false;
    const stream = new ReadableStream<Uint8Array>({
      cancel() {
        cancelSpy();
      },
      pull(controller) {
        if (!sentDone) {
          sentDone = true;
          controller.enqueue(
            encoder.encode(
              'data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n',
            ),
          );
          // 刻意不立即 close，模拟上游代理尚未断开长连接
        }
      },
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(stream, { status: 200 }),
    );

    const events = [];
    for await (const evt of createDefaultProviderRegistry()
      .get('openai-chat')
      .streamChat({
        messages: [{ content: 'hi', createdAt: 1, id: '1', role: 'user' }],
        model: 'glm-5.3-flash',
        provider: makeProvider({ protocol: 'openai-chat' }),
      })) {
      events.push(evt);
    }

    expect(events).toContainEqual({ delta: 'ok', type: 'text_delta' });
    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('deepseek-reasoner（always-on）即使 thinkingEnabled=false 仍保留历史 tool_calls 的 reasoning_content', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        makeStreamResponse([
          'data: {"choices":[{"delta":{"content":"修复完成"}}]}\n\n',
          'data: [DONE]\n\n',
        ]),
      );

    for await (const _evt of createDefaultProviderRegistry()
      .get('openai-chat')
      .streamChat({
        messages: [
          { content: '修复页面', createdAt: 1, id: 'u1', role: 'user' },
          {
            content: '',
            createdAt: 2,
            id: 'a1',
            reasoningContent: '前置思考',
            role: 'assistant',
            toolCalls: [{ arguments: '{}', id: 'tc1', name: 'add_node' }],
          },
          {
            content: '{"ok":true}',
            createdAt: 3,
            id: 't1',
            role: 'tool',
            toolCallId: 'tc1',
          },
        ],
        model: 'deepseek-reasoner',
        provider: makeProvider({
          id: 'deepseek',
          presetId: 'deepseek',
          protocol: 'openai-chat',
        }),
        thinkingEnabled: false,
      })) {
      // consume
    }

    const reqBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    const asstMsg = reqBody.messages.find(
      (m: Record<string, unknown>) => m.role === 'assistant',
    );
    expect(asstMsg.reasoning_content).toBe('前置思考');
  });
});
