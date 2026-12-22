import type {
  CanonicalMessage,
  ComponentConfigModelRecords,
} from '@aigen-designer/types';

import { describe, expect, it } from 'vitest';

import { BUILTIN_SKILLS } from '../skills/builtin';
import { SkillRegistry } from '../skills/skillRegistry';
import { SkillStore } from '../skills/skillStore';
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

  it('单回合超长工具链按完整工具组安全压缩且不破坏 tool_call_id 配对', () => {
    const msgs: CanonicalMessage[] = [
      { content: '生成完整订单管理页面', createdAt: 1, id: 'u1', role: 'user' },
    ];
    for (let i = 1; i <= 10; i++) {
      msgs.push(
        {
          content: '',
          createdAt: i * 10,
          id: `a_${i}`,
          role: 'assistant',
          toolCalls: [{ arguments: '{}', id: `tc_${i}`, name: 'add_node' }],
        },
        {
          content: `{"ok":true,"step":${i}}`,
          createdAt: i * 10 + 1,
          id: `t_${i}`,
          role: 'tool',
          toolCallId: `tc_${i}`,
          toolName: 'add_node',
        },
      );
    }
    const result = compactConversationMessages(msgs, {
      keepRecentToolGroups: 3,
      keepRecentTurns: 3,
    });
    expect(result.compacted).toBe(true);
    expect(result.messages[0].id).toBe('u1');
    expect(result.messages[0].content).toContain('生成完整订单管理页面');
    expect(result.messages[0].content).toContain('自动压缩摘要');
    // 禁止产生连续 user -> user
    expect(result.messages[1].role).toBe('assistant');
    // 校验最近 3 组工具调用与结果完整成对保留
    expect(result.messages.some((m) => m.toolCallId === 'tc_8')).toBe(true);
    expect(result.messages.some((m) => m.toolCallId === 'tc_9')).toBe(true);
    expect(result.messages.some((m) => m.toolCallId === 'tc_10')).toBe(true);
    expect(result.messages.some((m) => m.toolCallId === 'tc_1')).toBe(false);
  });

  it('messageSanitizer 对跨轮重复 toolCallId 全局唯一化、修复截断 JSON 参数并合并相邻 user（REG-001）', () => {
    const sanitized = sanitizeMessagesForRequest(
      [
        { content: '第一句', createdAt: 1, id: 'u1', role: 'user' },
        { content: '第二句', createdAt: 2, id: 'u2', role: 'user' },
        {
          content: '',
          createdAt: 3,
          id: 'a1',
          role: 'assistant',
          toolCalls: [
            {
              arguments: '{"id":"trunc',
              id: 'same_id',
              name: 'get_node_schema',
            },
          ],
        },
        {
          content: '{"error":"parse"}',
          createdAt: 4,
          id: 't1',
          role: 'tool',
          toolCallId: 'same_id',
        },
        {
          content: '',
          createdAt: 5,
          id: 'a2',
          role: 'assistant',
          toolCalls: [{ arguments: '{}', id: 'same_id', name: 'get_vars' }],
        },
        {
          content: '{"ok":true}',
          createdAt: 6,
          id: 't2',
          role: 'tool',
          toolCallId: 'same_id',
        },
      ],
      'sys',
    );
    // 相邻 user 已合并
    expect(sanitized[1].role).toBe('user');
    expect(sanitized[1].content).toContain('第一句');
    expect(sanitized[1].content).toContain('第二句');
    // 截断参数已修复为合法 JSON 对象
    const firstArgs = sanitized[2].toolCalls?.[0].arguments ?? '';
    expect(() => JSON.parse(firstArgs)).not.toThrow();
    // 跨轮重复 toolCallId 已全局唯一化且仍与各自 tool 消息成对
    const id1 = sanitized[2].toolCalls?.[0].id;
    const id2 = sanitized[4].toolCalls?.[0].id;
    expect(id1).not.toBe(id2);
    expect(sanitized[3].toolCallId).toBe(id1);
    expect(sanitized[5].toolCallId).toBe(id2);
  });

  it('messageSanitizer 对同一 assistant 重复 toolCallId 去重', () => {
    const sanitized = sanitizeMessagesForRequest(
      [
        {
          content: '',
          createdAt: 1,
          id: 'a_dup',
          role: 'assistant',
          toolCalls: [
            { arguments: '{}', id: 'dup_1', name: 'get_vars' },
            { arguments: '{}', id: 'dup_1', name: 'get_vars' },
          ],
        },
        {
          content: '{"ok":true}',
          createdAt: 2,
          id: 't_dup',
          role: 'tool',
          toolCallId: 'dup_1',
        },
      ],
      'sys',
    );
    expect(sanitized[1].toolCalls).toHaveLength(1);
    expect(sanitized.filter((m) => m.role === 'tool')).toHaveLength(1);
  });

  it('prompt 体积回归：精简 Core + 5 条内置技能目录较旧 6,698 字基线降低 >= 65%', () => {
    const kb = new ComponentKnowledgeBase(() => ({}));
    const registry = new SkillRegistry({
      builtinSkills: BUILTIN_SKILLS,
      store: new SkillStore({ storage: null }),
    });
    const catalog = registry.formatCatalogForPrompt();
    const promptWithSkills = buildSystemPrompt({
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
      skillCatalog: catalog,
    });
    const startIdx = promptWithSkills.indexOf(
      '## aigen-designer Schema 核心底线',
    );
    const endIdx = promptWithSkills.indexOf('## 当前画布状态快照');
    const corePlusCatalog = promptWithSkills.slice(startIdx, endIdx).trim();

    // 旧 schemaContract 基线为 6,698 字符，目标降低 >= 65%（即 <= 2,344 字符）
    const OLD_SCHEMA_CONTRACT_CHARS = 6698;
    expect(startIdx).toBeGreaterThan(-1);
    expect(endIdx).toBeGreaterThan(startIdx);
    expect(corePlusCatalog.length).toBeLessThanOrEqual(
      OLD_SCHEMA_CONTRACT_CHARS * 0.35,
    );
  });

  it('buildSystemPrompt 按模式正确注入 skillCatalog 与 activeSkillsPrompt，并跳过 @skill 附件截断通道', () => {
    const kb = new ComponentKnowledgeBase(() => ({}));
    const overview = {
      canvasMode: 'desktop' as const,
      cssLength: 0,
      methodNames: [],
      nodeCount: 1,
      reactiveRuleCount: 0,
      selectedNode: null,
      varNames: [],
    };
    const longSkillBody = `SKILL_BODY_${'X'.repeat(2600)}_END`;
    const agentPrompt = buildSystemPrompt({
      activeSkillsPrompt: `## 已激活技能规范\n${longSkillBody}`,
      contextAttachments: [
        {
          content: 'SHOULD_NOT_APPEAR_IN_ATTACHMENTS',
          id: 'table-pagination',
          kind: 'skill',
          label: '表格分页',
        },
      ],
      knowledgeBase: kb,
      mode: 'agent',
      overview,
      skillCatalog: '## 可用领域技能目录\n- `table-pagination`: 分页',
    });
    expect(agentPrompt).toContain('可用领域技能目录');
    expect(agentPrompt).toContain('load_skill');
    expect(agentPrompt).toContain(longSkillBody);
    expect(agentPrompt).not.toContain('SHOULD_NOT_APPEAR_IN_ATTACHMENTS');
    expect(agentPrompt).not.toContain('内容过长已截断');

    const askPrompt = buildSystemPrompt({
      activeSkillsPrompt: '## 已激活技能规范\nACTIVE_ASK',
      knowledgeBase: kb,
      mode: 'ask',
      overview,
      skillCatalog: '## 可用领域技能目录\nCATALOG_ASK',
    });
    expect(askPrompt).toContain('CATALOG_ASK');
    expect(askPrompt).toContain('ACTIVE_ASK');
    expect(askPrompt).toContain('load_skill');

    const patchPrompt = buildSystemPrompt({
      activeSkillsPrompt: '## 已激活技能规范\nACTIVE_PATCH',
      knowledgeBase: kb,
      mode: 'schema-patch',
      overview,
      skillCatalog: '## 可用领域技能目录\nCATALOG_SHOULD_SKIP',
    });
    expect(patchPrompt).not.toContain('CATALOG_SHOULD_SKIP');
    expect(patchPrompt).not.toContain('load_skill');
    expect(patchPrompt).toContain('ACTIVE_PATCH');
  });

  it('compactConversationMessages 在多轮和单轮工具链压缩摘要中均保留已激活技能提示', () => {
    const multiTurn: CanonicalMessage[] = [
      { content: 'u1', createdAt: 1, id: 'u1', role: 'user' },
      { content: 'a1', createdAt: 2, id: 'a1', role: 'assistant' },
      { content: 'u2', createdAt: 3, id: 'u2', role: 'user' },
      { content: 'a2', createdAt: 4, id: 'a2', role: 'assistant' },
    ];
    const multiRes = compactConversationMessages(multiTurn, {
      activeSkillIds: ['table-pagination', 'form-validation'],
      keepRecentTurns: 1,
    });
    expect(multiRes.compacted).toBe(true);
    expect(multiRes.messages[0].content).toContain(
      '已激活技能：table-pagination, form-validation',
    );

    const toolChain: CanonicalMessage[] = [
      { content: '长工具链', createdAt: 1, id: 'u1', role: 'user' },
    ];
    for (let i = 1; i <= 6; i++) {
      toolChain.push(
        {
          content: '',
          createdAt: i * 10,
          id: `a_${i}`,
          role: 'assistant',
          toolCalls: [{ arguments: '{}', id: `tc_${i}`, name: 'get_vars' }],
        },
        {
          content: '{"ok":true}',
          createdAt: i * 10 + 1,
          id: `t_${i}`,
          role: 'tool',
          toolCallId: `tc_${i}`,
          toolName: 'get_vars',
        },
      );
    }
    const toolRes = compactConversationMessages(toolChain, {
      activeSkillIds: ['page-methods-vars'],
      keepRecentToolGroups: 2,
      keepRecentTurns: 3,
    });
    expect(toolRes.compacted).toBe(true);
    expect(toolRes.messages[0].content).toContain(
      '已激活技能：page-methods-vars',
    );
  });
});
