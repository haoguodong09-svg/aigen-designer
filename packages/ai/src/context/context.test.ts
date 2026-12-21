import type {
  CanonicalMessage,
  ComponentConfigModelRecords,
} from '@aigen-designer/types';

import { describe, expect, it } from 'vitest';

import { compactConversationMessages } from './compactor';
import { ComponentKnowledgeBase } from './componentKnowledge';
import {
  ensureSafeErrorAssistantMessage,
  sanitizeMessagesForRequest,
} from './messageSanitizer';
import { truncateToolOutput } from './outputTruncator';
import { buildSystemPrompt } from './promptBuilder';
import { estimateTextTokens } from './tokenBudget';

describe('messageSanitizer (BUG-001 & BUG-002)', () => {
  it('保留完整配对的 assistant.toolCalls 与 role=tool 消息并置顶 system', () => {
    const messages: CanonicalMessage[] = [
      { content: '老系统提示', createdAt: 1, id: 's0', role: 'system' },
      { content: '帮我加按钮', createdAt: 2, id: 'u1', role: 'user' },
      {
        content: '',
        createdAt: 3,
        id: 'a1',
        role: 'assistant',
        toolCalls: [{ arguments: '{}', id: 'tc1', name: 'get_page_overview' }],
      },
      {
        content: '{"nodeCount":1}',
        createdAt: 4,
        id: 't1',
        role: 'tool',
        toolCallId: 'tc1',
        toolName: 'get_page_overview',
      },
      { content: '再加一个输入框', createdAt: 5, id: 'u2', role: 'user' },
    ];

    const sanitized = sanitizeMessagesForRequest(messages, '新系统提示');
    expect(sanitized[0].role).toBe('system');
    expect(sanitized[0].content).toBe('新系统提示');
    expect(sanitized.filter((m) => m.role === 'system')).toHaveLength(1);
    expect(sanitized[2].toolCalls?.[0].id).toBe('tc1');
    expect(sanitized[3].role).toBe('tool');
    expect(sanitized[3].toolCallId).toBe('tc1');
  });

  it('为缺失 tool 结果的孤儿 tool_calls 自动补齐失败 tool 消息，杜绝 400', () => {
    const messages: CanonicalMessage[] = [
      { content: '第一轮', createdAt: 1, id: 'u1', role: 'user' },
      {
        content: '',
        createdAt: 2,
        id: 'a1',
        role: 'assistant',
        toolCalls: [
          { arguments: '{}', id: 'tc1', name: 'get_vars' },
          { arguments: '{}', id: 'tc2', name: 'get_methods' },
        ],
      },
      {
        content: '{"ok":true}',
        createdAt: 3,
        id: 't1',
        role: 'tool',
        toolCallId: 'tc1',
      },
      { content: '第二轮追问', createdAt: 4, id: 'u2', role: 'user' },
    ];

    const sanitized = sanitizeMessagesForRequest(messages, 'sys');
    expect(sanitized[3].role).toBe('tool');
    expect(sanitized[3].toolCallId).toBe('tc1');
    expect(sanitized[4].role).toBe('tool');
    expect(sanitized[4].toolCallId).toBe('tc2');
    expect(sanitized[4].toolError).toBe(true);
    expect(sanitized[5].role).toBe('user');
  });

  it('丢弃无主孤立 tool 消息和非法角色', () => {
    const sanitized = sanitizeMessagesForRequest(
      [
        {
          content: 'orphan',
          createdAt: 1,
          id: 't0',
          role: 'tool',
          toolCallId: 'x',
        },
        { content: 'bad', createdAt: 2, id: 'b0', role: '' as any },
        { content: 'ok', createdAt: 3, id: 'u1', role: 'user' },
      ],
      'sys',
    );
    expect(sanitized.map((m) => m.id)).toEqual(['sys_prompt_active', 'u1']);
  });

  it('ensureSafeErrorAssistantMessage 保留 HTTP 状态与错误文本', () => {
    const msg = ensureSafeErrorAssistantMessage('e1', {
      code: 'bad_req',
      message: 'HTTP 400: invalid',
      status: 400,
    });
    expect(msg.role).toBe('assistant');
    expect(msg.error).toEqual({
      code: 'bad_req',
      message: 'HTTP 400: invalid',
      status: 400,
    });
  });
});

describe('compactor & promptBuilder & knowledgeBase', () => {
  it('压缩早期轮次且不拆散最近轮次的 tool_calls 配对', () => {
    const msgs: CanonicalMessage[] = [
      { content: 'u1', createdAt: 1, id: 'u1', role: 'user' },
      { content: 'a1', createdAt: 2, id: 'a1', role: 'assistant' },
      { content: 'u2', createdAt: 3, id: 'u2', role: 'user' },
      { content: 'a2', createdAt: 4, id: 'a2', role: 'assistant' },
      { content: 'u3', createdAt: 5, id: 'u3', role: 'user' },
      {
        content: '',
        createdAt: 6,
        id: 'a3',
        role: 'assistant',
        toolCalls: [{ arguments: '{}', id: 'c1', name: 'get_vars' }],
      },
      { content: '{}', createdAt: 7, id: 't1', role: 'tool', toolCallId: 'c1' },
    ];
    const result = compactConversationMessages(msgs, { keepRecentTurns: 1 });
    expect(result.compacted).toBe(true);
    expect(result.messages[0].content).toContain('自动压缩摘要');
    expect(result.messages.some((m) => m.toolCallId === 'c1')).toBe(true);
  });

  it('系统提示词强约束 methods 并禁止旧版 script', () => {
    const kb = new ComponentKnowledgeBase(
      () =>
        ({
          input: {
            component: {} as any,
            config: { attribute: [], event: [] },
            defaultSchema: { input: true, label: '输入框', type: 'input' },
            groupName: '表单',
          },
        }) satisfies ComponentConfigModelRecords,
    );
    const prompt = buildSystemPrompt({
      knowledgeBase: kb,
      mode: 'agent',
      overview: {
        canvasMode: 'desktop',
        cssLength: 0,
        methodNames: [],
        nodeCount: 1,
        reactiveRuleCount: 0,
        selectedNode: null,
        varNames: [],
      },
    });
    expect(prompt).toContain('methods');
    expect(prompt).toContain('严禁生成或写入已废弃的 `script` 字段');
    expect(prompt).toContain('node.on');
    expect(prompt).toContain('this.find');
    expect(prompt).toContain('input (输入框)');
    expect(estimateTextTokens(prompt)).toBeGreaterThan(20);
  });

  it('工具输出超长时正确头尾截断', () => {
    const longText = 'A'.repeat(200) + 'B'.repeat(200);
    const res = truncateToolOutput(longText, 100);
    expect(res.truncated).toBe(true);
    expect(res.text).toContain('输出已截断');
  });
});
