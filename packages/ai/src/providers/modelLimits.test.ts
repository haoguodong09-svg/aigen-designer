import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearMaxTokensFallbackCache,
  fetchWithMaxTokensFallback,
  formatTokenCountCompact,
  getCachedEffectiveMaxTokens,
  inferModelLimits,
  parseMaxTokensLimitFromError,
  resolveHarnessTokenBudget,
  resolveModelLimits,
  resolveRequestMaxTokens,
} from './modelLimits';

describe('modelLimits', () => {
  beforeEach(() => {
    clearMaxTokensFallbackCache();
  });

  it('infers per-model contextWindow and maxOutputTokens across major families', () => {
    expect(inferModelLimits('DeepSeek-V4.1-Flash-1214-Event')).toEqual({
      contextWindow: 128_000,
      maxOutputTokens: 32_768,
    });
    expect(inferModelLimits('deepseek-reasoner')).toEqual({
      contextWindow: 128_000,
      maxOutputTokens: 64_000,
    });
    expect(inferModelLimits('deepseek-chat')).toEqual({
      contextWindow: 128_000,
      maxOutputTokens: 8192,
    });
    expect(inferModelLimits('claude-sonnet-4-20250514')).toEqual({
      contextWindow: 200_000,
      maxOutputTokens: 64_000,
    });
    expect(inferModelLimits('gemini-2.5-pro')).toEqual({
      contextWindow: 1_048_576,
      maxOutputTokens: 65_536,
    });
    expect(inferModelLimits('gpt-5')).toEqual({
      contextWindow: 400_000,
      maxOutputTokens: 128_000,
    });
    expect(inferModelLimits('gpt-4.1')).toEqual({
      contextWindow: 1_047_576,
      maxOutputTokens: 32_768,
    });
    expect(inferModelLimits('unknown-local-model')).toEqual({
      contextWindow: 64_000,
      maxOutputTokens: 8192,
    });
  });

  it('prioritizes explicit capability overrides and clamps maxOutputTokens to 50% of contextWindow', () => {
    expect(
      resolveModelLimits('deepseek-chat', {
        contextWindow: 32_000,
        maxOutputTokens: 20_000,
      }),
    ).toEqual({
      contextWindow: 32_000,
      maxOutputTokens: 16_000,
    });
  });

  it('scales Harness multi-turn token budget proportionally with contextWindow', () => {
    expect(
      resolveHarnessTokenBudget({
        contextWindow: 64_000,
        maxOutputTokens: 8192,
      }),
    ).toBe(512_000);
    expect(
      resolveHarnessTokenBudget({
        contextWindow: 128_000,
        maxOutputTokens: 32_768,
      }),
    ).toBe(1_024_000);
    expect(
      resolveHarnessTokenBudget({
        contextWindow: 200_000,
        maxOutputTokens: 64_000,
      }),
    ).toBe(1_600_000);
    expect(
      resolveHarnessTokenBudget({
        contextWindow: 1_048_576,
        maxOutputTokens: 65_536,
      }),
    ).toBe(2_000_000);
    expect(formatTokenCountCompact(8192)).toBe('8K');
    expect(formatTokenCountCompact(32_768)).toBe('32K');
    expect(formatTokenCountCompact(128_000)).toBe('128K');
    expect(formatTokenCountCompact(1_048_576)).toBe('1M');
  });

  it('parses gateway max_tokens error and caches downgraded cap', async () => {
    expect(
      parseMaxTokensLimitFromError(
        'Invalid max_tokens: must be less than or equal to 16384',
      ),
    ).toBe(16_384);

    const body: Record<string, unknown> = { max_tokens: 32_768 };
    const send = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              message: 'max_tokens is too large, valid range [1, 12288]',
            },
          }),
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));

    const res = await fetchWithMaxTokensFallback({
      body,
      field: 'max_tokens',
      modelId: 'DeepSeek-V4.1-Flash-1214-Event',
      providerId: 'scnet',
      requestedMaxTokens: 32_768,
      send,
    });

    expect(res.ok).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
    expect(body.max_tokens).toBe(12_288);
    expect(
      getCachedEffectiveMaxTokens('scnet', 'DeepSeek-V4.1-Flash-1214-Event'),
    ).toBe(12_288);
    expect(
      resolveRequestMaxTokens(
        'scnet',
        'DeepSeek-V4.1-Flash-1214-Event',
        32_768,
      ),
    ).toBe(12_288);
  });
});
