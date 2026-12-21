import type { CanonicalMessage } from '@aigen-designer/types';

import { describe, expect, it } from 'vitest';

import { groupMessagesIntoTurns } from './turnGrouper';

function msg(
  partial: Partial<CanonicalMessage> & Pick<CanonicalMessage, 'id' | 'role'>,
): CanonicalMessage {
  return {
    content: '',
    createdAt: 1,
    ...partial,
  };
}

describe('groupMessagesIntoTurns', () => {
  it('将单轮中碎片化的过渡叙述、思考、工具与回滚点聚合成单一回合', () => {
    const messages: CanonicalMessage[] = [
      msg({ content: '帮我搭建表单', id: 'u1', role: 'user' }),
      msg({
        content: "I'll start by checking form details.",
        id: 'a1',
        role: 'assistant',
      }),
      msg({
        content: '{}',
        id: 't1',
        role: 'tool',
        toolDurationMs: 4,
        toolName: 'get_component_detail',
      }),
      msg({
        checkpointId: 'cp_1',
        content: '',
        id: 'a2',
        reasoningContent: '先检查属性再插入子树',
        reasoningImplicit: true,
        role: 'assistant',
      }),
      msg({
        content: '{"ok":true}',
        id: 't2',
        role: 'tool',
        toolDurationMs: 8,
        toolName: 'batch_add_nodes',
      }),
      msg({
        checkpointId: 'cp_2',
        content: '表单已搭建完成。',
        id: 'a3',
        role: 'assistant',
      }),
    ];

    const turns = groupMessagesIntoTurns(messages, false);
    expect(turns).toHaveLength(2);
    expect(turns[0].type).toBe('user');

    const turn = turns[1];
    expect(turn.type).toBe('assistant-turn');
    if (turn.type !== 'assistant-turn') return;

    expect(turn.finalMessage?.id).toBe('a3');
    expect(turn.checkpointId).toBe('cp_1');
    expect(turn.steps.map((s) => s.type)).toEqual([
      'narration',
      'tool',
      'reasoning',
      'tool',
    ]);
    expect(turn.stepStats).toMatchObject({
      hasError: false,
      hasReasoning: true,
      narrationCount: 1,
      reasoningCount: 1,
      reasoningImplicit: true,
      toolCount: 2,
      totalMs: 12,
    });
  });

  it('无最终正文时仍保留错误卡、回滚点与工具轨迹', () => {
    const messages: CanonicalMessage[] = [
      msg({ content: '执行', id: 'u1', role: 'user' }),
      msg({
        content: 'err',
        id: 't1',
        role: 'tool',
        toolDurationMs: 3,
        toolError: true,
        toolName: 'add_node',
      }),
      msg({
        checkpointId: 'cp_err',
        content: '',
        error: { message: '网络错误', status: 500 },
        id: 'a1',
        role: 'assistant',
      }),
    ];

    const turns = groupMessagesIntoTurns(messages, false);
    const turn = turns[1];
    expect(turn.type).toBe('assistant-turn');
    if (turn.type !== 'assistant-turn') return;

    expect(turn.finalMessage).toBeNull();
    expect(turn.inlineCards).toHaveLength(1);
    expect(turn.checkpointId).toBe('cp_err');
    expect(turn.stepStats.hasError).toBe(true);
  });

  it('流式输出期间无后续工具的正文直接作为 finalMessage 展示', () => {
    const messages: CanonicalMessage[] = [
      msg({ content: '你好', id: 'u1', role: 'user' }),
      msg({
        content: '正在流式',
        id: 'a1',
        reasoningContent: '思考一下',
        role: 'assistant',
      }),
    ];

    const turns = groupMessagesIntoTurns(messages, true);
    const turn = turns[1];
    expect(turn.type).toBe('assistant-turn');
    if (turn.type !== 'assistant-turn') return;

    expect(turn.isActive).toBe(true);
    expect(turn.finalMessage?.id).toBe('a1');
    expect(turn.steps.map((s) => s.type)).toEqual(['reasoning']);
  });
});
