import { beforeEach, describe, expect, it } from 'vitest';

import {
  applyThinkingControl,
  clearThinkingUnsupportedCache,
  isThinkingParamError,
  markThinkingUnsupported,
  resolveThinkingProfile,
  stripThinkingControl,
} from './thinkingProfile';

describe('thinkingProfile', () => {
  beforeEach(() => {
    clearThinkingUnsupportedCache();
  });

  it('classifies toggleable, always-on, and unsupported models accurately', () => {
    expect(
      resolveThinkingProfile(
        {
          baseUrl: 'https://api.scnet.cn/api/llm/v1',
          id: 'scnet',
          presetId: 'scnet',
          protocol: 'openai-chat',
        },
        'DeepSeek-V4.1-Flash-1214-Event',
      ),
    ).toEqual({ mode: 'toggleable', strategy: 'openai-chat-thinking' });

    expect(
      resolveThinkingProfile(
        {
          baseUrl: 'https://api.deepseek.com/v1',
          id: 'ds',
          presetId: 'deepseek',
          protocol: 'openai-chat',
        },
        'deepseek-reasoner',
      ),
    ).toEqual({ mode: 'always-on', strategy: 'none' });

    expect(
      resolveThinkingProfile(
        {
          baseUrl: 'https://api.openai.com/v1',
          id: 'oa',
          presetId: 'openai',
          protocol: 'openai-chat',
        },
        'gpt-4o-mini',
      ),
    ).toEqual({ mode: 'unsupported', strategy: 'none' });

    expect(
      resolveThinkingProfile(
        {
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          id: 'gem',
          presetId: 'gemini',
          protocol: 'google-gemini',
        },
        'gemini-2.5-flash',
      ),
    ).toEqual({ mode: 'toggleable', strategy: 'gemini-budget' });

    expect(
      resolveThinkingProfile(
        {
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          id: 'gem',
          presetId: 'gemini',
          protocol: 'google-gemini',
        },
        'gemini-2.5-pro',
      ),
    ).toEqual({ mode: 'always-on', strategy: 'none' });

    expect(
      resolveThinkingProfile(
        {
          baseUrl: 'http://localhost:11434',
          id: 'ol',
          presetId: 'ollama',
          protocol: 'ollama-native',
        },
        'qwen3:8b',
      ),
    ).toEqual({ mode: 'toggleable', strategy: 'ollama-think' });
  });

  it('writes explicit disable params for toggleable models and omits for always-on/unsupported', () => {
    const scnetBody: Record<string, unknown> = {};
    expect(
      applyThinkingControl(
        scnetBody,
        { mode: 'toggleable', strategy: 'openai-chat-thinking' },
        false,
      ),
    ).toBe(true);
    expect(scnetBody.thinking).toEqual({ type: 'disabled' });

    const dashBody: Record<string, unknown> = {};
    applyThinkingControl(
      dashBody,
      { mode: 'toggleable', strategy: 'dashscope-enable-thinking' },
      false,
    );
    expect(dashBody.enable_thinking).toBe(false);

    const gemBody: Record<string, unknown> = {};
    applyThinkingControl(
      gemBody,
      { mode: 'toggleable', strategy: 'gemini-budget' },
      false,
    );
    expect(gemBody.generationConfig).toEqual({
      thinkingConfig: { thinkingBudget: 0 },
    });

    const lockBody: Record<string, unknown> = {};
    expect(
      applyThinkingControl(
        lockBody,
        { mode: 'always-on', strategy: 'none' },
        false,
      ),
    ).toBe(false);
    expect(lockBody).toEqual({});
  });

  it('supports unsupported cache, strip helper, and param error detection', () => {
    markThinkingUnsupported('scnet', 'DeepSeek-V4.1-Flash-1214-Event');
    expect(
      resolveThinkingProfile(
        {
          baseUrl: 'https://api.scnet.cn/api/llm/v1',
          id: 'scnet',
          presetId: 'scnet',
          protocol: 'openai-chat',
        },
        'DeepSeek-V4.1-Flash-1214-Event',
      ).mode,
    ).toBe('unsupported');

    const body: Record<string, unknown> = {
      enable_thinking: false,
      generationConfig: {
        temperature: 0.2,
        thinkingConfig: { thinkingBudget: 0 },
      },
      thinking: { type: 'disabled' },
    };
    stripThinkingControl(body);
    expect(body).toEqual({ generationConfig: { temperature: 0.2 } });

    expect(isThinkingParamError(400, 'Unknown parameter: thinking')).toBe(true);
    expect(isThinkingParamError(401, 'thinking unauthorized')).toBe(false);
  });
});
