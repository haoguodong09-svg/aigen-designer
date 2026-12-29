import type {
  CanonicalMessage,
  ComponentConfigModelRecords,
} from '@aigen-designer/types';

import { describe, expect, it } from 'vitest';

import { BUILTIN_SKILLS } from '../skills/builtin';
import { SkillRegistry } from '../skills/skillRegistry';
import { SkillStore } from '../skills/skillStore';
import { CheckpointStore } from '../storage/checkpointStore';
import {
  getLastConversationSaveError,
  loadConversations,
  saveConversations,
} from '../storage/conversationStore';
import { getSchemaCounts } from '../tools/builtinTools';
import {
  applyCompactionState,
  compactContextWithLlm,
  compactConversationMessages,
  isCompactionSummaryMessage,
  pruneOldToolResults,
} from './compactor';
import { ComponentKnowledgeBase } from './componentKnowledge';
import {
  ensureSafeErrorAssistantMessage,
  sanitizeMessagesForRequest,
} from './messageSanitizer';
import {
  resolveToolOutputMaxChars,
  ToolOutputSpillStore,
  truncateToolOutput,
} from './outputTruncator';
import { buildEphemeralTurnContext, buildSystemPrompt } from './promptBuilder';
import {
  computeContextPressure,
  estimateAnchoredPromptTokens,
  estimateConversationTokens,
  estimateRequestOverheadTokens,
  estimateTextTokens,
  resolveTokenBudget,
  shouldCompactContext,
} from './tokenBudget';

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

  it('多轮连续第 2、3 次压缩不会将旧摘要截断为 120 字，且自然落入工具组原子压缩', () => {
    let msgs: CanonicalMessage[] = [
      {
        content: '第一需求：创建用户列表页',
        createdAt: 1,
        id: 'u1',
        role: 'user',
      },
      { content: '已创建表格骨架', createdAt: 2, id: 'a1', role: 'assistant' },
      { content: '第二需求：新增筛选栏', createdAt: 3, id: 'u2', role: 'user' },
      { content: '已添加查询表单', createdAt: 4, id: 'a2', role: 'assistant' },
      {
        content: '第三需求：增加分页逻辑',
        createdAt: 5,
        id: 'u3',
        role: 'user',
      },
      {
        content: '已绑定 pageSize 和 total',
        createdAt: 6,
        id: 'a3',
        role: 'assistant',
      },
      {
        content: '第四需求：增加导出按钮',
        createdAt: 7,
        id: 'u4',
        role: 'user',
      },
      { content: '已添加导出按钮', createdAt: 8, id: 'a4', role: 'assistant' },
      {
        content: '第五需求：增加弹窗编辑',
        createdAt: 9,
        id: 'u5',
        role: 'user',
      },
      { content: '已添加编辑弹窗', createdAt: 10, id: 'a5', role: 'assistant' },
      {
        content: '第六需求：补全校验规则',
        createdAt: 11,
        id: 'u6',
        role: 'user',
      },
      { content: '开始校验', createdAt: 12, id: 'a6', role: 'assistant' },
    ];

    const first = compactConversationMessages(msgs, {
      keepRecentToolGroups: 2,
      keepRecentTurns: 3,
      maxSummaryChars: 1600,
    });
    expect(first.compacted).toBe(true);
    expect(isCompactionSummaryMessage(first.messages[0])).toBe(true);
    expect(first.messages[0].meta?.kind).toBe('compaction_summary');
    expect(first.messages[0].content).toContain('第一需求：创建用户列表页');
    expect(first.messages[0].content).toContain('第三需求：增加分页逻辑');

    // 第 2 次压缩：真实用户轮次为 3 (<= keepRecentTurns)，自动落入工具组原子压缩并完整保留既有摘要
    const second = compactConversationMessages(first.messages, {
      keepRecentToolGroups: 2,
      keepRecentTurns: 3,
      maxSummaryChars: 1600,
    });
    expect(second.compacted).toBe(true);
    expect(
      second.messages.filter((m) => isCompactionSummaryMessage(m)),
    ).toHaveLength(1);
    expect(second.messages[0].content).toContain('第一需求：创建用户列表页');
    expect(second.messages[0].content).toContain('第四需求：增加导出按钮');
    expect(second.messages[0].content).not.toContain(
      '- 用户: [历史上下文自动压缩摘要]',
    );

    // 第 3 次压缩：追加多组工具调用后再次压缩
    msgs = [
      ...second.messages,
      {
        content: '',
        createdAt: 20,
        id: 'at1',
        role: 'assistant',
        toolCalls: [{ arguments: '{}', id: 'call_t1', name: 'get_vars' }],
      },
      {
        content: '{"vars":["a"]}',
        createdAt: 21,
        id: 'tt1',
        role: 'tool',
        toolCallId: 'call_t1',
        toolName: 'get_vars',
      },
      {
        content: '',
        createdAt: 22,
        id: 'at2',
        role: 'assistant',
        toolCalls: [{ arguments: '{}', id: 'call_t2', name: 'get_methods' }],
      },
      {
        content: '{"methods":["submit"]}',
        createdAt: 23,
        id: 'tt2',
        role: 'tool',
        toolCallId: 'call_t2',
        toolName: 'get_methods',
      },
      {
        content: '',
        createdAt: 24,
        id: 'at3',
        role: 'assistant',
        toolCalls: [{ arguments: '{}', id: 'call_t3', name: 'add_node' }],
      },
      {
        content: '{"ok":true}',
        createdAt: 25,
        id: 'tt3',
        role: 'tool',
        toolCallId: 'call_t3',
        toolName: 'add_node',
      },
    ];
    const third = compactConversationMessages(msgs, {
      keepRecentToolGroups: 2,
      keepRecentTurns: 3,
      maxSummaryChars: 1600,
    });
    expect(third.compacted).toBe(true);
    expect(
      third.messages.filter((m) => isCompactionSummaryMessage(m)),
    ).toHaveLength(1);
    expect(third.messages[0].content).toContain('第一需求：创建用户列表页');
    expect(third.messages.some((m) => m.toolCallId === 'call_t2')).toBe(true);
    expect(third.messages.some((m) => m.toolCallId === 'call_t3')).toBe(true);
  });

  it('单回合工具链多次重复压缩严格封顶 maxSummaryChars，不发生累计膨胀', () => {
    const maxSummaryChars = 320;
    let msgs: CanonicalMessage[] = [
      { content: '构建复杂审批表单', createdAt: 1, id: 'u1', role: 'user' },
    ];
    for (let round = 1; round <= 4; round++) {
      for (let i = 1; i <= 5; i++) {
        const id = `r${round}_${i}`;
        msgs.push(
          {
            content: `步骤说明 ${id} ${'细节'.repeat(20)}`,
            createdAt: round * 100 + i * 2,
            id: `a_${id}`,
            role: 'assistant',
            toolCalls: [{ arguments: '{}', id: `tc_${id}`, name: 'add_node' }],
          },
          {
            content: '{"ok":true}',
            createdAt: round * 100 + i * 2 + 1,
            id: `t_${id}`,
            role: 'tool',
            toolCallId: `tc_${id}`,
            toolName: 'add_node',
          },
        );
      }
      const res = compactConversationMessages(msgs, {
        keepRecentToolGroups: 2,
        keepRecentTurns: 3,
        maxSummaryChars,
      });
      expect(res.compacted).toBe(true);
      msgs = res.messages;
      const summaryPart =
        msgs[0].content.split('\n\n[历史上下文自动压缩摘要]')[1];
      expect(summaryPart).toBeDefined();
      const rebuiltSummary = `[历史上下文自动压缩摘要]${summaryPart}`;
      expect(Array.from(rebuiltSummary).length).toBeLessThanOrEqual(
        maxSummaryChars,
      );
      expect(msgs[0].content.match(/\[历史上下文自动压缩摘要\]/g)).toHaveLength(
        1,
      );
    }
  });

  it('forceOverflow 溢出强压模式保留头部与最新原子尾单元', () => {
    const msgs: CanonicalMessage[] = [
      { content: '目标页面', createdAt: 1, id: 'u1', role: 'user' },
      {
        content: '',
        createdAt: 2,
        id: 'a1',
        role: 'assistant',
        toolCalls: [{ arguments: '{}', id: 'tc1', name: 'get_page_overview' }],
      },
      {
        content: 'X'.repeat(800),
        createdAt: 3,
        id: 't1',
        role: 'tool',
        toolCallId: 'tc1',
        toolName: 'get_page_overview',
      },
      {
        content: '',
        createdAt: 4,
        id: 'a2',
        role: 'assistant',
        toolCalls: [{ arguments: '{}', id: 'tc2', name: 'add_node' }],
      },
      {
        content: '{"ok":true}',
        createdAt: 5,
        id: 't2',
        role: 'tool',
        toolCallId: 'tc2',
        toolName: 'add_node',
      },
    ];
    const res = compactConversationMessages(msgs, {
      forceOverflow: true,
      keepRecentToolGroups: 6,
      keepRecentTurns: 3,
    });
    expect(res.compacted).toBe(true);
    expect(res.messages.some((m) => m.toolCallId === 'tc2')).toBe(true);
    expect(res.messages.some((m) => m.toolCallId === 'tc1')).toBe(false);
  });

  it('resolveTokenBudget 覆盖 4K/8K/128K(deepseek-reasoner)/200K/1M 且恒满足 threshold + reserve <= window', () => {
    const cases = [
      { contextWindow: 4096, maxOutputTokens: 2048 },
      { contextWindow: 4096, maxOutputTokens: undefined },
      { contextWindow: 8192, maxOutputTokens: 4096 },
      { contextWindow: 128_000, maxOutputTokens: 64_000 },
      { contextWindow: 128_000, maxOutputTokens: 8192 },
      { contextWindow: 200_000, maxOutputTokens: 64_000 },
      { contextWindow: 1_048_576, maxOutputTokens: 65_536 },
    ];

    for (const c of cases) {
      const budget = resolveTokenBudget(c);
      // 不得把 4096 静默抬升到 8192
      expect(budget.contextWindow).toBe(c.contextWindow);
      expect(
        budget.thresholdTokens + budget.reserveOutputTokens,
      ).toBeLessThanOrEqual(budget.contextWindow);
      expect(budget.thresholdTokens).toBeGreaterThan(0);
      expect(budget.headroomTokens).toBeGreaterThanOrEqual(512);
    }

    // deepseek-reasoner 128K/64K 专用校验：阈值必须留出至少 6400 headroom
    const ds = resolveTokenBudget(128_000, 64_000);
    expect(ds.reserveOutputTokens).toBe(64_000);
    expect(ds.thresholdTokens).toBe(57_600);
    expect(ds.thresholdTokens + ds.reserveOutputTokens).toBe(121_600);
  });

  it('shouldCompactContext 与混合锚点估算正确计入 systemPrompt 和 tool schema 开销', () => {
    const budget = resolveTokenBudget({
      contextWindow: 4096,
      maxOutputTokens: 1024,
    });
    const shortMsgs: CanonicalMessage[] = [
      { content: '你好', createdAt: 1, id: 'u1', role: 'user' },
    ];
    expect(shouldCompactContext(shortMsgs, budget)).toBe(false);

    const bigSystem = '规则约束'.repeat(1600);
    const overhead = estimateRequestOverheadTokens(bigSystem, 2000);
    expect(overhead).toBeGreaterThan(budget.thresholdTokens);
    expect(
      shouldCompactContext(shortMsgs, budget, {
        systemPrompt: bigSystem,
        toolSchemaChars: 2000,
      }),
    ).toBe(true);

    const anchored = estimateAnchoredPromptTokens({
      anchor: { baseEstimatedTokens: 1000, realPromptTokens: 1400 },
      messages: shortMsgs,
      systemPrompt: 'sys',
      toolSchemasJsonLength: 100,
    });
    expect(anchored).toBeGreaterThan(0);
  });

  it('token 估算正确覆盖 CJK、Ext-A、标点、假名、韩文、全角、emoji 与密集 JSON', () => {
    expect(estimateTextTokens('')).toBe(0);
    const asciiProse = 'hello world simple text prose content here';
    const denseJson = '{"id":"n1","type":"input","props":{"a":1,"b":[2,3]}}';
    const cjkMixed = '你好，世界！　ＡＢＣ　あいう　한글　㐀㐁';
    const withEmoji = '完成🎉🚀🔥';

    const proseDensity = estimateTextTokens(asciiProse) / asciiProse.length;
    const jsonDensity = estimateTextTokens(denseJson) / denseJson.length;
    expect(jsonDensity).toBeGreaterThan(proseDensity);
    expect(estimateTextTokens(cjkMixed)).toBeGreaterThan(18);
    expect(estimateTextTokens(withEmoji)).toBeGreaterThanOrEqual(8);
  });

  it('pruneOldToolResults 与 ToolOutputSpillStore 及 truncateToolOutput 支持 Unicode 代理对安全截断与 JSON 标记', () => {
    // 窗口自适应上限
    expect(resolveToolOutputMaxChars(4096)).toBe(3000);
    expect(resolveToolOutputMaxChars(8192)).toBe(4500);
    expect(resolveToolOutputMaxChars(128_000)).toBe(12_000);
    expect(resolveToolOutputMaxChars(1_000_000)).toBe(24_000);

    // Emoji 代理对安全截断，绝不产生孤立代理项
    const emojiStr = '😀'.repeat(100);
    const emojiRes = truncateToolOutput(emojiStr, 40);
    expect(emojiRes.truncated).toBe(true);
    expect(() => encodeURIComponent(emojiRes.text)).not.toThrow();

    // 合法 JSON 截断使用 JSON 专用标记
    const bigJson = JSON.stringify({
      items: Array.from({ length: 50 }, (_, i) => ({ id: i, text: 'hello' })),
    });
    const jsonRes = truncateToolOutput(bigJson, 120);
    expect(jsonRes.truncated).toBe(true);
    expect(jsonRes.text).toContain('JSON 已截断');

    // pruneOldToolResults 仅剪枝保护窗口之外的旧 tool 结果
    const msgs: CanonicalMessage[] = [
      { content: 'go', createdAt: 1, id: 'u1', role: 'user' },
      {
        content: '',
        createdAt: 2,
        id: 'a1',
        role: 'assistant',
        toolCalls: [{ arguments: '{}', id: 'old_tc', name: 'get_page_schema' }],
      },
      {
        content: '旧输出'.repeat(400),
        createdAt: 3,
        id: 't1',
        role: 'tool',
        toolCallId: 'old_tc',
        toolName: 'get_page_schema',
      },
      {
        content: '',
        createdAt: 4,
        id: 'a2',
        role: 'assistant',
        toolCalls: [{ arguments: '{}', id: 'new_tc', name: 'get_vars' }],
      },
      {
        content: '新输出'.repeat(400),
        createdAt: 5,
        id: 't2',
        role: 'tool',
        toolCallId: 'new_tc',
        toolName: 'get_vars',
      },
    ];
    const pruned = pruneOldToolResults(msgs, {
      keepRecentToolGroups: 1,
      maxCharsPerResult: 200,
    });
    expect(pruned.prunedCount).toBe(1);
    expect(pruned.savedTokens).toBeGreaterThan(0);
    expect(pruned.messages.find((m) => m.id === 't1')?.content).toContain(
      '已截断',
    );
    expect(pruned.messages.find((m) => m.id === 't2')?.content).not.toContain(
      '已截断',
    );

    // Spill store LRU 与按码点分页读取
    const spill = new ToolOutputSpillStore({ maxBytes: 4096, maxEntries: 2 });
    const id1 = spill.save('tool_a', '🚀'.repeat(40));
    const id2 = spill.save('tool_b', 'B'.repeat(40));
    // 读取 id1 提升活跃度，随后写入 id3 应淘汰 id2 而非 id1
    const page = spill.read(id1, 0, 10);
    expect(page.found).toBe(true);
    expect(page.hasMore).toBe(true);
    expect(page.totalChars).toBe(40);
    expect(() => encodeURIComponent(page.slice)).not.toThrow();

    const id3 = spill.save('tool_c', 'C'.repeat(40));
    expect(spill.read(id2).found).toBe(false);
    expect(spill.read(id1).found).toBe(true);
    expect(spill.read(id3).found).toBe(true);
  });

  it('compactContextWithLlm 支持成功摘要、体积膨胀拒绝与异常自动回退确定性摘要', async () => {
    const msgs: CanonicalMessage[] = [
      {
        content: `需求一：${'详细背景'.repeat(80)}`,
        createdAt: 1,
        id: 'u1',
        role: 'user',
      },
      {
        content: `回应一：${'分析过程'.repeat(80)}`,
        createdAt: 2,
        id: 'a1',
        role: 'assistant',
      },
      {
        content: `需求二：${'进一步约束'.repeat(80)}`,
        createdAt: 3,
        id: 'u2',
        role: 'user',
      },
      {
        content: `回应二：${'实现方案'.repeat(80)}`,
        createdAt: 4,
        id: 'a2',
        role: 'assistant',
      },
      { content: '最新问题', createdAt: 5, id: 'u3', role: 'user' },
      { content: '最新答复', createdAt: 6, id: 'a3', role: 'assistant' },
    ];

    const llmOk = await compactContextWithLlm({
      activeSkillIds: ['table-pagination'],
      keepRecentTurns: 1,
      messages: msgs,
      summarize: async (prompt) => {
        expect(prompt).toContain('用户目标与约束');
        expect(prompt).toContain('table-pagination');
        return '1. 用户目标与约束：实现表格分页\n2. 待办下一步：补充导出按钮';
      },
    });
    expect(llmOk.compacted).toBe(true);
    expect(llmOk.mode).toBe('llm');
    expect(llmOk.messages[0].content).toContain('实现表格分页');
    expect(llmOk.compactionState?.mode).toBe('llm');

    // 摘要比被遮蔽片段更大时拒绝，回退 deterministic
    const llmRejected = await compactContextWithLlm({
      keepRecentTurns: 1,
      maxSummaryChars: 5000,
      messages: msgs,
      summarize: async () => '膨胀'.repeat(3000),
    });
    expect(llmRejected.compacted).toBe(true);
    expect(llmRejected.mode).toBe('deterministic');

    // 回调抛错时自动回退 deterministic
    const llmFallback = await compactContextWithLlm({
      keepRecentTurns: 1,
      messages: msgs,
      summarize: async () => {
        throw new Error('network down');
      },
    });
    expect(llmFallback.compacted).toBe(true);
    expect(llmFallback.mode).toBe('deterministic');
    expect(llmFallback.messages[0].content).toContain('自动压缩摘要');
  });

  it('applyCompactionState 非破坏性投影持久化压缩检查点，原 conv.messages 不受修改', () => {
    const fullMsgs: CanonicalMessage[] = [
      { content: 'u1', createdAt: 1, id: 'u1', role: 'user' },
      { content: 'a1', createdAt: 2, id: 'a1', role: 'assistant' },
      { content: 'u2', createdAt: 3, id: 'u2', role: 'user' },
      { content: 'a2', createdAt: 4, id: 'a2', role: 'assistant' },
      { content: 'u3', createdAt: 5, id: 'u3', role: 'user' },
    ];
    const snapshot = fullMsgs.map((m) => ({ ...m }));
    const res = compactConversationMessages(fullMsgs, {
      compactionId: 'ckpt_stable_1',
      keepRecentTurns: 1,
    });
    expect(res.compacted).toBe(true);
    expect(res.compactionState).toBeDefined();

    const projected = applyCompactionState(fullMsgs, res.compactionState);
    expect(fullMsgs).toEqual(snapshot);
    expect(projected[0].id).toBe('ckpt_stable_1');
    expect(projected[0].meta?.kind).toBe('compaction_summary');
    expect(projected.slice(1).map((m) => m.id)).toEqual(['u3']);
  });

  it('conversationStore 持久化 compactionState 并在 localStorage 配额超出时优雅降级', () => {
    const originalStorage = globalThis.localStorage;
    const store = new Map<string, string>();
    let maxBytes = 100_000;
    const mockStorage: Storage = {
      clear: () => store.clear(),
      getItem: (k: string) => store.get(k) ?? null,
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      get length() {
        return store.size;
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      setItem: (k: string, v: string) => {
        if (v.length > maxBytes) {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }
        store.set(k, v);
      },
    };
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: mockStorage,
    });

    try {
      const convs = [
        {
          compactionState: {
            coveredMessageCount: 4,
            coveredThroughMessageId: 'a2',
            createdAt: 100,
            id: 'comp_1',
            mode: 'llm' as const,
            sourceMessageCount: 6,
            summary: '[历史上下文自动压缩摘要]\n摘要',
          },
          id: 'active_conv',
          messages: [
            { content: 'hi', createdAt: 1, id: 'u1', role: 'user' as const },
          ],
          mode: 'agent' as const,
          title: '当前',
          updatedAt: 200,
        },
        {
          id: 'old_conv',
          messages: [
            {
              content: 'T'.repeat(2500),
              createdAt: 1,
              id: 'ot1',
              role: 'tool' as const,
              toolCallId: 'c1',
              toolName: 'get_page_schema',
            },
          ],
          mode: 'agent' as const,
          title: '旧会话',
          updatedAt: 100,
        },
      ];

      maxBytes = 1500;
      const ok = saveConversations(convs, {
        activeConversationId: 'active_conv',
      });
      expect(ok).toBe(true);
      expect(getLastConversationSaveError()).toBeNull();

      const loaded = loadConversations();
      expect(loaded[0].compactionState?.id).toBe('comp_1');
      expect(loaded[0].compactionState?.mode).toBe('llm');

      // 极端配额限制下返回 false 并记录错误
      maxBytes = 10;
      let reported: Error | null = null;
      const failed = saveConversations(convs, {
        activeConversationId: 'active_conv',
        onSaveError: (err) => {
          reported = err;
        },
      });
      expect(failed).toBe(false);
      expect(reported).toBeTruthy();
      expect(getLastConversationSaveError()).toBeTruthy();
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: originalStorage,
      });
    }
  });

  it('compactConversationMessages 在 multi_turn 尾部超 targetMaxTokens 时自动剪枝并可收紧为工具链压缩', () => {
    const msgs: CanonicalMessage[] = [
      { content: '第一轮需求', createdAt: 1, id: 'u1', role: 'user' },
      { content: '第一轮响应', createdAt: 2, id: 'a1', role: 'assistant' },
      { content: '第二轮需求', createdAt: 3, id: 'u2', role: 'user' },
      {
        content: '',
        createdAt: 4,
        id: 'a2_1',
        role: 'assistant',
        toolCalls: [{ arguments: '{}', id: 'tc_21', name: 'get_page_schema' }],
      },
      {
        content: 'X'.repeat(6000),
        createdAt: 5,
        id: 't2_1',
        role: 'tool',
        toolCallId: 'tc_21',
        toolName: 'get_page_schema',
      },
      {
        content: '',
        createdAt: 6,
        id: 'a2_2',
        role: 'assistant',
        toolCalls: [{ arguments: '{}', id: 'tc_22', name: 'get_vars' }],
      },
      {
        content: 'Y'.repeat(6000),
        createdAt: 7,
        id: 't2_2',
        role: 'tool',
        toolCallId: 'tc_22',
        toolName: 'get_vars',
      },
      {
        content: '',
        createdAt: 8,
        id: 'a2_3',
        role: 'assistant',
        toolCalls: [{ arguments: '{}', id: 'tc_23', name: 'get_methods' }],
      },
      {
        content: '{"ok":true}',
        createdAt: 9,
        id: 't2_3',
        role: 'tool',
        toolCallId: 'tc_23',
        toolName: 'get_methods',
      },
    ];

    const res = compactConversationMessages(msgs, {
      keepRecentTurns: 1,
      targetMaxTokens: 800,
    });
    expect(res.compacted).toBe(true);
    expect(res.savedTokens).toBeGreaterThan(2000);
    expect(estimateConversationTokens(res.messages)).toBeLessThanOrEqual(800);
    // 最近工具组配对依然完整
    expect(res.messages.some((m) => m.toolCallId === 'tc_23')).toBe(true);
  });

  it('compactConversationMessages 在单轮超长工具输出超过 targetMaxTokens 时也能触发剪枝', () => {
    const msgs: CanonicalMessage[] = [
      { content: '查询全页', createdAt: 1, id: 'u1', role: 'user' },
      {
        content: '',
        createdAt: 2,
        id: 'a1',
        role: 'assistant',
        toolCalls: [{ arguments: '{}', id: 'tc1', name: 'get_page_schema' }],
      },
      {
        content: 'Z'.repeat(8000),
        createdAt: 3,
        id: 't1',
        role: 'tool',
        toolCallId: 'tc1',
        toolName: 'get_page_schema',
      },
    ];
    const res = compactConversationMessages(msgs, {
      keepRecentTurns: 3,
      targetMaxTokens: 500,
    });
    expect(res.compacted).toBe(true);
    expect(res.savedTokens).toBeGreaterThan(1000);
    expect(res.messages.find((m) => m.id === 't1')?.content).toContain(
      '已截断',
    );
  });

  it('omitVolatileBlocks 保持系统提示词字节级稳定，并由 buildEphemeralTurnContext 承载易变块；包含语言匹配与权威计数规则', () => {
    const kb = new ComponentKnowledgeBase(() => ({}));
    const overviewA = {
      canvasMode: 'desktop' as const,
      cssLength: 0,
      methodNames: [],
      nodeCount: 1,
      reactiveRuleCount: 0,
      selectedNode: null,
      varNames: [],
    };
    const overviewB = {
      canvasMode: 'mobile' as const,
      cssLength: 120,
      methodNames: ['refreshTable'],
      nodeCount: 18,
      reactiveRuleCount: 3,
      selectedNode: { id: 'tbl_1', label: '表格', type: 'table' },
      varNames: ['rows', 'total'],
    };

    const sysA = buildSystemPrompt({
      currentPlan: [{ id: '1', status: 'in_progress', title: '步骤A' }],
      knowledgeBase: kb,
      mode: 'agent',
      omitVolatileBlocks: true,
      overview: overviewA,
      transientDirective: '提醒A',
      verificationFeedback: ['问题A'],
    });
    const sysB = buildSystemPrompt({
      currentPlan: [{ id: '2', status: 'completed', title: '步骤B' }],
      knowledgeBase: kb,
      mode: 'agent',
      omitVolatileBlocks: true,
      overview: overviewB,
      transientDirective: '提醒B',
      verificationFeedback: ['问题B'],
    });

    expect(sysA).toBe(sysB);
    expect(sysA).not.toContain('当前画布状态快照');
    expect(sysA).not.toContain('步骤A');
    expect(sysA).not.toContain('提醒A');
    expect(sysA).not.toContain('问题A');
    expect(sysA).toContain('输出语言匹配');
    expect(sysA).toContain('totalNodes');
    expect(sysA).toContain('totalVars');
    expect(sysA).toContain('totalMethods');
    expect(sysA).toContain('totalRules');

    const ephB = buildEphemeralTurnContext({
      currentPlan: [{ id: '2', status: 'completed', title: '步骤B' }],
      overview: overviewB,
      transientDirective: '提醒B',
      verificationFeedback: ['问题B'],
    });
    expect(ephB).toContain('当前画布状态快照');
    expect(ephB).toContain('节点总数: 18');
    expect(ephB).toContain('步骤B');
    expect(ephB).toContain('问题B');
    expect(ephB).toContain('提醒B');
  });

  it('computeContextPressure 以 usedTokens / contextWindow 为主口径并附带 usableBudgetTokens 与 budgetRatio', () => {
    const budget = resolveTokenBudget({
      contextWindow: 100_000,
      maxOutputTokens: 10_000,
    });
    const pressure = computeContextPressure({
      budget,
      compactions: 1,
      estimatedTokens: 40_000,
      realPromptTokens: 50_000,
    });
    expect(pressure.usedTokens).toBe(50_000);
    expect(pressure.usableBudgetTokens).toBe(budget.pressureBudgetTokens);
    expect(pressure.windowRatio).toBeCloseTo(0.5);
    expect(pressure.usageRatio).toBe(pressure.windowRatio);
    expect(pressure.budgetRatio).toBeCloseTo(
      50_000 / budget.pressureBudgetTokens,
    );
  });

  it('checkpointStore 内存回退支持每会话 10 条上限、全局 30 条 LRU 淘汰与按会话删除', async () => {
    const store = new CheckpointStore({
      maxGlobal: 30,
      maxPerConversation: 10,
      useMemoryOnly: true,
    });
    const makeSchema = (label: string) => ({
      canvas: { mode: 'desktop' as const },
      css: '',
      methods: {},
      reactiveRules: [],
      schemas: [{ id: 'root', label, type: 'page' }],
      vars: {},
    });

    // 同一会话写入 12 条，仅保留最新 10 条
    for (let i = 1; i <= 12; i++) {
      await store.save({
        conversationId: 'conv_a',
        createdAt: i * 10,
        id: `a_${i}`,
        label: `step ${i}`,
        schema: makeSchema(`step ${i}`),
      });
    }
    const listA = await store.listByConversation('conv_a');
    expect(listA).toHaveLength(10);
    expect(await store.has('a_1')).toBe(false);
    expect(await store.has('a_2')).toBe(false);
    expect(await store.has('a_12')).toBe(true);
    // 返回结果按创建时间倒序
    expect(listA[0].id).toBe('a_12');

    // 访问最旧的 a_3 提升 LRU 活跃度
    expect((await store.get('a_3'))?.label).toBe('step 3');

    // 再写入 3 个会话共 21 条（总数 31 > 30），LRU 应淘汰 a_4 而非刚访问的 a_3
    for (const [conv, base] of [
      ['conv_b', 1000],
      ['conv_c', 2000],
      ['conv_d', 3000],
    ] as const) {
      for (let i = 1; i <= 7; i++) {
        await store.save({
          conversationId: conv,
          createdAt: base + i,
          id: `${conv}_${i}`,
          label: `${conv} ${i}`,
          schema: makeSchema(`${conv} ${i}`),
        });
      }
    }
    expect(await store.has('a_3')).toBe(true);
    expect(await store.has('a_4')).toBe(false);

    // 按会话删除与清空
    await store.deleteByConversation('conv_b');
    expect(await store.listByConversation('conv_b')).toHaveLength(0);
    expect(await store.has('conv_c_1')).toBe(true);

    await store.clear();
    expect(await store.has('conv_c_1')).toBe(false);
  });

  it('getSchemaCounts 返回权威节点/变量/方法/联动规则计数', () => {
    const counts = getSchemaCounts({
      canvas: { mode: 'desktop' },
      css: '',
      methods: { m1: { type: 'JSFunction', value: 'function m1(){}' } },
      reactiveRules: [
        {
          effects: { hidden: true },
          enabled: true,
          id: 'r1',
          targetField: 'name',
        },
        {
          effects: { disabled: true },
          enabled: true,
          id: 'r2',
          targetField: 'age',
        },
      ],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            { id: 'f1', type: 'input' },
            { id: 'f2', type: 'button' },
          ],
        },
      ],
      vars: { a: 1, b: 2, c: 3 },
    });
    expect(counts).toEqual({
      totalMethods: 1,
      totalNodes: 3,
      totalRules: 2,
      totalVars: 3,
    });
  });

  it('buildSystemPrompt 支持单个带批注节点并在同节点多条批注时仅输出一次快照', () => {
    const kb = new ComponentKnowledgeBase(() => ({}));
    const overview = {
      canvasMode: 'desktop' as const,
      cssLength: 0,
      methodNames: [],
      nodeCount: 2,
      reactiveRuleCount: 0,
      selectedNode: null,
      varNames: [],
    };
    const snapshot = '```json\n{"id":"btn_submit","type":"button"}\n```';

    const singlePrompt = buildSystemPrompt({
      contextAttachments: [
        {
          annotationId: 'ann_1',
          content: snapshot,
          id: 'btn_submit',
          kind: 'node',
          label: '提交按钮',
          note: '  改为 primary 样式  ',
          subtitle: 'button · #btn_submit',
        },
      ],
      knowledgeBase: kb,
      mode: 'agent',
      overview,
    });

    expect(singlePrompt).toContain(
      '### @提交按钮 [node:btn_submit] (button · #btn_submit)\n修改说明: 改为 primary 样式\n```json\n{"id":"btn_submit","type":"button"}\n```',
    );
    expect(singlePrompt).not.toContain('（节点快照同上）');

    const multiPrompt = buildSystemPrompt({
      contextAttachments: [
        {
          annotationId: 'ann_1',
          content: snapshot,
          id: 'btn_submit',
          kind: 'node',
          label: '提交按钮',
          note: '改为 primary 样式',
          subtitle: 'button · #btn_submit',
        },
        {
          annotationId: 'ann_2',
          content: snapshot,
          id: 'btn_submit',
          kind: 'node',
          label: '提交按钮',
          note: '点击时增加 loading 状态',
          subtitle: 'button · #btn_submit',
        },
        {
          annotationId: 'ann_3',
          content: snapshot,
          id: 'btn_submit',
          kind: 'node',
          label: '提交按钮',
          note: '间距调整为 12px',
          subtitle: 'button · #btn_submit',
        },
      ],
      knowledgeBase: kb,
      mode: 'agent',
      overview,
    });

    expect(multiPrompt).toContain('修改说明: 改为 primary 样式');
    expect(multiPrompt).toContain('修改说明: 点击时增加 loading 状态');
    expect(multiPrompt).toContain('修改说明: 间距调整为 12px');
    expect(multiPrompt.split(snapshot)).toHaveLength(2);
    expect(multiPrompt.split('（节点快照同上）')).toHaveLength(3);
  });

  it('buildSystemPrompt 同节点重复批注在剩余预算耗尽后仍保留修改说明且不消耗快照预算', () => {
    const kb = new ComponentKnowledgeBase(() => ({}));
    const overview = {
      canvasMode: 'desktop' as const,
      cssLength: 0,
      methodNames: [],
      nodeCount: 2,
      reactiveRuleCount: 0,
      selectedNode: null,
      varNames: [],
    };
    const bigSnapshot = `\`\`\`json\n${'A'.repeat(1988)}\n\`\`\``;
    const filler = 'B'.repeat(2000);

    const prompt = buildSystemPrompt({
      contextAttachments: [
        {
          annotationId: 'ann_a',
          content: bigSnapshot,
          id: 'card_1',
          kind: 'node',
          label: '卡片一',
          note: '第一条批注',
        },
        {
          content: filler,
          id: 'var_1',
          kind: 'var',
          label: '变量一',
        },
        {
          content: filler,
          id: 'var_2',
          kind: 'var',
          label: '变量二',
        },
        {
          annotationId: 'ann_b',
          content: bigSnapshot,
          id: 'card_1',
          kind: 'node',
          label: '卡片一',
          note: '第二条批注',
        },
      ],
      knowledgeBase: kb,
      mode: 'agent',
      overview,
    });

    expect(prompt).toContain('修改说明: 第一条批注');
    expect(prompt).toContain('修改说明: 第二条批注');
    expect(prompt).toContain('（节点快照同上）');
    expect(prompt.split(bigSnapshot)).toHaveLength(2);
  });

  it('pruneOldToolResults 支持 exemptToolNames 豁免 load_skill 工具输出不被截断', () => {
    const bigSkill = `{"ok":true,"data":{"id":"table-pagination","body":"${'规'.repeat(800)}"}}`;
    const bigSchema = `{"ok":true,"data":"${'X'.repeat(1200)}"}`;
    const msgs: CanonicalMessage[] = [
      { content: 'u1', createdAt: 1, id: 'u1', role: 'user' },
      {
        content: '',
        createdAt: 2,
        id: 'a1',
        role: 'assistant',
        toolCalls: [{ arguments: '{}', id: 'tc1', name: 'load_skill' }],
      },
      {
        content: bigSkill,
        createdAt: 3,
        id: 't1',
        role: 'tool',
        toolCallId: 'tc1',
        toolName: 'load_skill',
      },
      {
        content: '',
        createdAt: 4,
        id: 'a2',
        role: 'assistant',
        toolCalls: [{ arguments: '{}', id: 'tc2', name: 'get_node_schema' }],
      },
      {
        content: bigSchema,
        createdAt: 5,
        id: 't2',
        role: 'tool',
        toolCallId: 'tc2',
        toolName: 'get_node_schema',
      },
      { content: 'u2', createdAt: 6, id: 'u2', role: 'user' },
    ];

    const pruned = pruneOldToolResults(msgs, {
      exemptToolNames: new Set(['load_skill']),
      keepRecentToolGroups: 1,
      maxCharsPerResult: 200,
      minCharsToPrune: 200,
    });
    expect(pruned.prunedCount).toBe(1);
    expect(pruned.messages.find((m) => m.id === 't1')?.content).toBe(bigSkill);
    expect(pruned.messages.find((m) => m.id === 't2')?.content).toContain(
      '已截断',
    );
  });
});
