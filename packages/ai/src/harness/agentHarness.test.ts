import type {
  AiProviderConfig,
  CanonicalMessage,
  PageSchema,
} from '@aigen-designer/types';

import type { ProviderAdapter, ProviderStreamEvent } from '../providers/types';
import type { DesignerHostBridge } from '../tools/builtinTools';
import type { AiToolDefinition } from '../tools/toolRegistry';
import type { HarnessEvent } from './types';

import { describe, expect, it, vi } from 'vitest';

import { ComponentKnowledgeBase } from '../context/componentKnowledge';
import { ProviderAdapterRegistry } from '../providers/registry';
import { BUILTIN_SKILLS } from '../skills/builtin';
import { SkillRegistry } from '../skills/skillRegistry';
import { SkillStore } from '../skills/skillStore';
import { createSkillTools } from '../skills/skillTools';
import { createBuiltinTools } from '../tools/builtinTools';
import { ToolRegistry } from '../tools/toolRegistry';
import { AgentHarness } from './agentHarness';
import { CheckpointManager } from './checkpointManager';
import { PermissionEngine } from './permissionEngine';
import { TraceCollector } from './traceCollector';

function createMockAdapter(
  scriptedTurns: Array<
    (req: {
      messages: CanonicalMessage[];
      thinkingEnabled?: boolean;
      tools?: Array<{ name: string }>;
    }) => ProviderStreamEvent[]
  >,
): ProviderAdapter & {
  capturedRequests: CanonicalMessage[][];
  capturedThinking: Array<boolean | undefined>;
  capturedToolNames: string[][];
} {
  const capturedRequests: CanonicalMessage[][] = [];
  const capturedThinking: Array<boolean | undefined> = [];
  const capturedToolNames: string[][] = [];
  let idx = 0;
  return {
    capturedRequests,
    capturedThinking,
    capturedToolNames,
    protocol: 'openai-chat',
    async *streamChat(request) {
      capturedRequests.push(request.messages.map((m) => ({ ...m })));
      capturedThinking.push(request.thinkingEnabled);
      capturedToolNames.push((request.tools ?? []).map((t) => t.name));
      const fn = scriptedTurns[idx++];
      if (!fn) {
        yield { delta: '默认完成', type: 'text_delta' };
        yield { type: 'done' };
        return;
      }
      for (const evt of fn({
        messages: request.messages,
        thinkingEnabled: request.thinkingEnabled,
        tools: request.tools,
      })) {
        yield evt;
      }
    },
    listModels: async () => [],
  };
}

function setupHarness(
  adapter: ProviderAdapter,
  options?: {
    budget?: import('@aigen-designer/types').AgentLoopBudget;
    commitTurnHistory?: (label: string, immediate?: boolean) => void;
    confirmPolicy?: 'ask-destructive' | 'ask-writes' | 'auto-session';
    enableLlmCompaction?: boolean;
    extraTools?: AiToolDefinition[];
    initialActiveSkills?: import('@aigen-designer/types').SkillActivation[];
    maxConsecutiveErrors?: number;
    maxToolRounds?: number;
    onActiveSkillsChange?: (
      skills: import('@aigen-designer/types').SkillActivation[],
    ) => void;
    pinnedSkillIds?: string[];
    requestApproval?: () => Promise<
      | 'allow-once'
      | 'allow-risk-session'
      | 'allow-session'
      | 'deny'
      | {
          decision:
            | 'allow-once'
            | 'allow-risk-session'
            | 'allow-session'
            | 'deny';
          note?: string;
        }
    >;
    requestUserInput?: (
      req: import('@aigen-designer/types').UserDecisionRequest,
      signal: AbortSignal,
    ) => Promise<import('@aigen-designer/types').UserDecisionResponse>;
    skillRegistry?: SkillRegistry;
    toolTimeoutMs?: number;
  },
) {
  const pageSchema: PageSchema = {
    methods: {},
    reactiveRules: [],
    schemas: [
      { id: 'root', label: '页面', props: {}, type: 'page', children: [] },
    ],
    vars: { keepMe: 1 },
  };
  const bridge: DesignerHostBridge = {
    getComponentConfig: (type) =>
      type === 'button'
        ? {
            component: {} as never,
            config: { attribute: [], event: [] },
            defaultSchema: { label: '按钮', props: {}, type: 'button' },
            groupName: '基础元素',
          }
        : undefined,
    pageSchema,
    pushHistory: vi.fn(),
    setSelectedNode: vi.fn(),
    state: { selectedNode: pageSchema.schemas[0] },
  };
  const knowledgeBase = new ComponentKnowledgeBase(() => ({}));
  const toolRegistry = new ToolRegistry();
  toolRegistry.registerAll(createBuiltinTools(bridge));
  if (options?.skillRegistry) {
    toolRegistry.registerAll(createSkillTools());
  }
  if (options?.extraTools) {
    toolRegistry.registerAll(options.extraTools);
  }
  const providerRegistry = new ProviderAdapterRegistry();
  providerRegistry.register(adapter);
  const checkpoints = new CheckpointManager();
  const permissions = new PermissionEngine(
    options?.confirmPolicy ?? 'ask-destructive',
  );
  const traceCollector = new TraceCollector();
  const harness = new AgentHarness({
    budget: options?.budget,
    checkpoints,
    commitTurnHistory: options?.commitTurnHistory,
    enableLlmCompaction: options?.enableLlmCompaction,
    getComponentConfig: bridge.getComponentConfig,
    getOverview: () => ({
      canvasMode: 'desktop',
      cssLength: 0,
      methodNames: Object.keys(pageSchema.methods ?? {}),
      nodeCount: 1 + (pageSchema.schemas[0].children?.length ?? 0),
      reactiveRuleCount: 0,
      selectedNode: null,
      varNames: Object.keys(pageSchema.vars ?? {}),
    }),
    getPageSchema: () => pageSchema,
    getSelectedNode: () => bridge.state.selectedNode,
    initialActiveSkills: options?.initialActiveSkills,
    knowledgeBase,
    maxConsecutiveErrors: options?.maxConsecutiveErrors,
    maxToolRounds: options?.maxToolRounds,
    onActiveSkillsChange: options?.onActiveSkillsChange,
    permissions,
    pinnedSkillIds: options?.pinnedSkillIds,
    providerRegistry,
    requestApproval: options?.requestApproval ?? (async () => 'allow-once'),
    requestUserInput: options?.requestUserInput,
    skillRegistry: options?.skillRegistry,
    toolRegistry,
    toolTimeoutMs: options?.toolTimeoutMs,
    traceCollector,
  });

  const provider: AiProviderConfig = {
    apiKey: 'sk-mock-123456',
    baseUrl: 'https://mock.local/v1',
    enabled: true,
    fetchedModels: [],
    id: 'mock',
    model: 'mock-model',
    name: 'Mock',
    protocol: 'openai-chat',
    useProxy: false,
  };

  return { bridge, checkpoints, harness, pageSchema, provider, traceCollector };
}

describe('agentHarness', () => {
  it('bUG-001 端到端回归：第一轮工具调用后第二轮用户追问完整携带 role=tool 配对', async () => {
    const adapter = createMockAdapter([
      () => [
        {
          toolCall: { arguments: '{}', id: 'tc_1', name: 'get_page_overview' },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      () => [
        { delta: '当前页面有 1 个根节点。', type: 'text_delta' },
        { type: 'done' },
      ],
      () => [
        { delta: '第二轮回答成功！', type: 'text_delta' },
        { type: 'done' },
      ],
    ]);
    const { harness, provider } = setupHarness(adapter);

    const turn1 = await harness.runTurn({
      input: '查看当前页面',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });
    expect(turn1.trace.status).toBe('completed');
    expect(
      turn1.messages.some((m) => m.role === 'tool' && m.toolCallId === 'tc_1'),
    ).toBe(true);

    const turn2 = await harness.runTurn({
      input: '继续告诉我节点数',
      messages: turn1.messages,
      mode: 'agent',
      model: 'mock-model',
      provider,
    });
    expect(turn2.trace.status).toBe('completed');
    const lastRequest = adapter.capturedRequests[2];
    expect(lastRequest[0].role).toBe('system');
    const asstIdx = lastRequest.findIndex(
      (m) => m.toolCalls?.[0]?.id === 'tc_1',
    );
    expect(asstIdx).toBeGreaterThan(0);
    expect(lastRequest[asstIdx + 1]?.role).toBe('tool');
    expect(lastRequest[asstIdx + 1]?.toolCallId).toBe('tc_1');
  });

  it('destructive 工具审批拒绝时不执行写入并回灌 rejected 给模型', async () => {
    const adapter = createMockAdapter([
      () => [
        {
          toolCall: {
            arguments: '{"name":"keepMe"}',
            id: 'del_1',
            name: 'delete_var',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      () => [
        { delta: '已尊重您的决定取消删除。', type: 'text_delta' },
        { type: 'done' },
      ],
    ]);
    const { harness, pageSchema, provider, traceCollector } = setupHarness(
      adapter,
      {
        requestApproval: async () => 'deny',
      },
    );

    const res = await harness.runTurn({
      input: '删除 keepMe 变量',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });
    expect(pageSchema.vars?.keepMe).toBe(1);
    expect(res.trace.status).toBe('completed');
    expect(traceCollector.listAudits()[0].status).toBe('denied');
  });

  it('重复工具调用先软干预提醒，持续重复才优雅暂停并收束 (loop_detected)', async () => {
    const adapter = createMockAdapter([
      () => [
        {
          toolCall: { arguments: '{}', id: 'c1', name: 'get_page_overview' },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      () => [
        {
          toolCall: { arguments: '{}', id: 'c2', name: 'get_page_overview' },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      () => [
        {
          toolCall: { arguments: '{}', id: 'c3', name: 'get_page_overview' },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      () => [
        { delta: '已暂停并总结当前进展。', type: 'text_delta' },
        { type: 'done' },
      ],
    ]);
    const { harness, provider } = setupHarness(adapter, {
      budget: { maxRepeatInterventions: 1 },
    });
    const res = await harness.runTurn({
      input: '死循环测试',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });
    expect(res.trace.status).toBe('paused');
    expect(res.trace.stopReason).toBe('loop_detected');
    expect(res.trace.recoveryNudges).toBeGreaterThanOrEqual(1);
    expect(
      res.messages.some(
        (m) => m.role === 'tool' && m.content.includes('repeated'),
      ),
    ).toBe(true);
    expect(
      res.messages.some((m) => m.content.includes('已暂停并总结当前进展')),
    ).toBe(true);
  });

  it('只读工具并发执行且严格保持 role=tool 顺序配对', async () => {
    const adapter = createMockAdapter([
      () => [
        {
          toolCall: { arguments: '{}', id: 'r1', name: 'get_page_overview' },
          type: 'tool_call',
        },
        {
          toolCall: { arguments: '{}', id: 'r2', name: 'get_vars' },
          type: 'tool_call',
        },
        {
          toolCall: { arguments: '{}', id: 'r3', name: 'get_methods' },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      () => [{ delta: '读取完成', type: 'text_delta' }, { type: 'done' }],
    ]);
    const { harness, provider } = setupHarness(adapter);
    const res = await harness.runTurn({
      input: '读取页面信息',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });
    const toolMsgs = res.messages.filter((m) => m.role === 'tool');
    expect(toolMsgs.map((m) => m.toolCallId)).toEqual(['r1', 'r2', 'r3']);
    expect(res.trace.stopReason).toBe('end_turn');
  });

  it('预算触顶优雅暂停并结算计划，支持 isResume 断点续跑完成', async () => {
    const adapter = createMockAdapter([
      // Turn 1: 更新计划为进行中并添加一个按钮
      () => [
        {
          toolCall: {
            arguments: JSON.stringify({
              steps: [
                { id: 's1', status: 'in_progress', title: '创建按钮' },
                { id: 's2', status: 'pending', title: '收尾验证' },
              ],
            }),
            id: 'p1',
            name: 'update_plan',
          },
          type: 'tool_call',
        },
        {
          toolCall: {
            arguments: '{"type":"button","targetId":"root","label":"A"}',
            id: 'a1',
            name: 'add_node',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      // Wrap-up turn after hitting maxTurns=1
      () => [
        { delta: '已完成创建按钮，等待继续。', type: 'text_delta' },
        { type: 'done' },
      ],
      // Resume Turn: 完成计划
      () => [
        {
          toolCall: {
            arguments: JSON.stringify({
              steps: [
                { id: 's1', status: 'completed', title: '创建按钮' },
                { id: 's2', status: 'completed', title: '收尾验证' },
              ],
            }),
            id: 'p2',
            name: 'update_plan',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      () => [{ delta: '全部完成！', type: 'text_delta' }, { type: 'done' }],
    ]);

    const { harness, provider } = setupHarness(adapter, {
      budget: { maxTurns: 1, softWrapUpTurnsLeft: 1 },
    });

    const first = await harness.runTurn({
      input: '搭建按钮并验证',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });
    expect(first.trace.status).toBe('paused');
    expect(first.trace.stopReason).toBe('budget_exhausted');
    expect(harness.getPlan()[0].status).toBe('blocked');
    // 验证软预算提醒注入了尾部临时 user 上下文，系统前缀保持稳定且未污染消息历史
    const req0 = adapter.capturedRequests[0];
    expect(req0[0].content).not.toContain('本段仅剩');
    expect(req0[req0.length - 1].role).toBe('user');
    expect(req0[req0.length - 1].content).toContain('本段仅剩');
    expect(first.messages.some((m) => m.content.includes('本段仅剩'))).toBe(
      false,
    );

    // 验证新 runTurn（isResume: true）保留原有 planSteps 并可正常继续推进
    const resumedAdapter = createMockAdapter([
      () => [
        {
          toolCall: {
            arguments: JSON.stringify({
              steps: [
                { id: 's1', status: 'completed', title: '创建按钮' },
                { id: 's2', status: 'completed', title: '收尾验证' },
              ],
            }),
            id: 'p2',
            name: 'update_plan',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      () => [{ delta: '全部完成！', type: 'text_delta' }, { type: 'done' }],
    ]);
    const resumedHarness = setupHarness(resumedAdapter, {
      budget: { maxTurns: 4 },
    });
    const resumedTurn = await resumedHarness.harness.runTurn({
      input: '继续完成',
      isResume: true,
      messages: first.messages,
      mode: 'agent',
      model: 'mock-model',
      provider: resumedHarness.provider,
    });
    expect(resumedTurn.trace.stopReason).toBe('end_turn');
    expect(
      resumedHarness.harness.getPlan().every((s) => s.status === 'completed'),
    ).toBe(true);
  });

  it('写操作前自动创建检查点，支持一键回滚还原 PageSchema', async () => {
    const adapter = createMockAdapter([
      () => [
        {
          toolCall: {
            arguments: '{"type":"button","targetId":"root","label":"新按钮"}',
            id: 'add_1',
            name: 'add_node',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      () => [{ delta: '已添加按钮', type: 'text_delta' }, { type: 'done' }],
    ]);
    const { checkpoints, harness, pageSchema, provider } =
      setupHarness(adapter);
    await harness.runTurn({
      input: '加一个按钮',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });
    expect(pageSchema.schemas[0].children).toHaveLength(1);
    const ckptList = checkpoints.list();
    expect(ckptList).toHaveLength(1);

    checkpoints.restore(ckptList[0].id, (snapshot) => {
      pageSchema.schemas = snapshot.schemas;
    });
    expect(pageSchema.schemas[0].children).toHaveLength(0);
  });

  it('ask_user 触发 awaiting_input、持久化回执并在原回合继续执行所选方案', async () => {
    const adapter = createMockAdapter([
      // Turn 1: 发起决策提问
      () => [
        {
          toolCall: {
            arguments: JSON.stringify({
              questions: [
                {
                  header: '替换策略',
                  id: 'strategy',
                  options: [
                    {
                      description: '删除原 text 节点并替换为只读 input',
                      id: 'replace',
                      label: '直接删除并替换',
                      recommended: true,
                    },
                    { id: 'hide', label: '隐藏保留原节点' },
                  ],
                  prompt: '请选择替换请假时长的方式',
                },
              ],
            }),
            id: 'ask_1',
            name: 'ask_user',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      // Turn 2: 根据决策结果直接添加组件
      () => [
        {
          toolCall: {
            arguments:
              '{"type":"button","targetId":"root","label":"已按决策添加"}',
            id: 'add_after_ask',
            name: 'add_node',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      () => [{ delta: '已完成替换', type: 'text_delta' }, { type: 'done' }],
    ]);

    const statuses: string[] = [];
    const { harness, pageSchema, provider } = setupHarness(adapter, {
      budget: { maxWallClockMs: 50 },
      requestUserInput: async () => {
        // 模拟用户阅读并决策等待 70ms（超过 maxWallClockMs=50），验证暂停计时生效
        await new Promise((resolve) => setTimeout(resolve, 70));
        return {
          action: 'submit',
          answers: { strategy: '直接删除并替换' },
          customText: '标签保持 100px',
        };
      },
    });
    harness.subscribe((evt) => {
      if (evt.type === 'status_changed') statuses.push(evt.status);
    });

    const result = await harness.runTurn({
      input: '把请假时长改成表单组件',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });

    expect(statuses).toContain('awaiting_input');
    expect(result.trace.stopReason).toBe('end_turn');
    expect(pageSchema.schemas[0].children).toHaveLength(1);
    const askToolMsg = result.messages.find((m) => m.toolName === 'ask_user');
    expect(askToolMsg?.userDecision?.response.action).toBe('submit');
    expect(askToolMsg?.userDecision?.response.customText).toBe(
      '标签保持 100px',
    );
    // 内部回执副本不应重复序列化进模型上下文
    expect(askToolMsg?.content).not.toContain('decisionRecord');
  });

  it('审批拒绝附带替代说明 note 时回传给模型改道处理', async () => {
    const adapter = createMockAdapter([
      () => [
        {
          toolCall: {
            arguments: '{"name":"keepMe"}',
            id: 'del_var_note',
            name: 'delete_var',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      () => [
        { delta: '已按你的建议保留变量并改为隐藏。', type: 'text_delta' },
        { type: 'done' },
      ],
    ]);

    const { harness, pageSchema, provider } = setupHarness(adapter, {
      requestApproval: async () => ({
        decision: 'deny',
        note: '改为隐藏，不要删除',
      }),
    });

    const result = await harness.runTurn({
      input: '删掉 keepMe',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });

    expect(pageSchema.vars?.keepMe).toBe(1);
    const toolMsg = result.messages.find((m) => m.toolName === 'delete_var');
    expect(toolMsg?.content).toContain('改为隐藏，不要删除');
    expect(result.trace.stopReason).toBe('end_turn');
  });

  it('allow-risk-session 一次授权覆盖所有删除类工具，且 durationMs 排除人工等待耗时', async () => {
    const adapter = createMockAdapter([
      () => [
        {
          toolCall: {
            arguments: '{"name":"keepMe"}',
            id: 'del_var_1',
            name: 'delete_var',
          },
          type: 'tool_call',
        },
        {
          toolCall: {
            arguments: '{"id":"r1"}',
            id: 'del_rule_1',
            name: 'delete_reactive_rule',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      () => [{ delta: '已清理完毕', type: 'text_delta' }, { type: 'done' }],
    ]);

    let approvalCalls = 0;
    const { harness, provider, traceCollector } = setupHarness(adapter, {
      requestApproval: async () => {
        approvalCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 60));
        return 'allow-risk-session';
      },
    });

    await harness.runTurn({
      input: '清理旧变量和规则',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });

    expect(approvalCalls).toBe(1);
    const audits = traceCollector.listAudits();
    const varAudit = audits.find((a) => a.toolName === 'delete_var');
    expect(varAudit?.approvalWaitMs).toBeGreaterThanOrEqual(45);
    expect(varAudit?.durationMs).toBeLessThan(40);
  });

  it('50 次连续工具调用长链路结合真实 promptTokens 自动触发压缩且零畸形配对（REG-001）', async () => {
    const turns: Array<
      () => Array<
        | { delta: string; type: 'text_delta' }
        | {
            toolCall: { arguments: string; id: string; name: string };
            type: 'tool_call';
          }
        | { type: 'done' }
        | {
            type: 'usage';
            usage: {
              completionTokens: number;
              promptTokens: number;
              totalTokens: number;
            };
          }
      >
    > = Array.from({ length: 25 }, (_, i) => () => [
      {
        toolCall: {
          arguments: `{"name":"v_${i}_a","value":${i}}`,
          id: `tc_${i}_a`,
          name: 'upsert_var',
        },
        type: 'tool_call' as const,
      },
      {
        toolCall: {
          arguments: `{"name":"v_${i}_b","value":${i}}`,
          id: `tc_${i}_b`,
          name: 'upsert_var',
        },
        type: 'tool_call' as const,
      },
      {
        type: 'usage' as const,
        usage: {
          completionTokens: 200,
          promptTokens: i >= 12 ? 95_000 : 20_000,
          totalTokens: i >= 12 ? 95_200 : 20_200,
        },
      },
      { type: 'done' as const },
    ]);
    turns.push(() => [
      { delta: '完成 50 次工具操作', type: 'text_delta' },
      { type: 'done' },
    ]);

    const adapter = createMockAdapter(turns);
    const { harness, provider } = setupHarness(adapter, {
      budget: { maxToolCalls: 80, maxTotalTokens: 5_000_000, maxTurns: 30 },
    });

    const result = await harness.runTurn({
      input: '连续执行 50 次变量写入',
      messages: [],
      mode: 'agent',
      model: 'DeepSeek-V4.1-Flash-1214-Event',
      provider,
    });

    expect(result.trace.stopReason).toBe('end_turn');
    expect(result.trace.toolCallCount).toBe(50);
    expect(result.trace.compactions).toBeGreaterThanOrEqual(1);
    // 校验最终历史无相邻 user->user
    for (let i = 1; i < result.messages.length; i++) {
      expect(
        result.messages[i - 1].role === 'user' &&
          result.messages[i].role === 'user',
      ).toBe(false);
    }
  });

  it('skills 端到端：load_skill 触发记录、压缩存活重注入、pinned 绕过 2000 字截断且不降级', async () => {
    const longBody = `LONG_SKILL_START_${'A'.repeat(2600)}_LONG_SKILL_END`;
    const skillRegistry = new SkillRegistry({
      builtinSkills: BUILTIN_SKILLS,
      hostSkills: [
        {
          body: longBody,
          id: 'custom-long-skill',
          manifest: {
            description: '超长自定义技能测试',
            name: '超长技能',
          },
          source: 'host',
        },
      ],
      store: new SkillStore({ storage: null }),
    });

    const adapter = createMockAdapter([
      // Turn 1: 调用 load_skill 加载 table-pagination 与已固定的 custom-long-skill
      () => [
        {
          toolCall: {
            arguments: '{"name":"table-pagination"}',
            id: 'ls_1',
            name: 'load_skill',
          },
          type: 'tool_call',
        },
        {
          toolCall: {
            arguments: '{"name":"custom-long-skill"}',
            id: 'ls_2',
            name: 'load_skill',
          },
          type: 'tool_call',
        },
        {
          type: 'usage',
          usage: {
            completionTokens: 50,
            promptTokens: 99_000,
            totalTokens: 99_050,
          },
        },
        { type: 'done' },
      ],
      // Turn 2: 触发压缩后仍应在 system prompt 中看到完整正文与目录
      () => [{ delta: '已完成', type: 'text_delta' }, { type: 'done' }],
    ]);

    const loadedEvents: Array<{ mode: string; skillId: string }> = [];
    let persistedSkills: import('@aigen-designer/types').SkillActivation[] = [];
    const { harness, provider } = setupHarness(adapter, {
      onActiveSkillsChange: (skills) => {
        persistedSkills = skills;
      },
      skillRegistry,
    });
    harness.subscribe((evt) => {
      if (evt.type === 'skill_loaded') {
        loadedEvents.push({ mode: evt.mode, skillId: evt.skillId });
      }
    });

    const history: CanonicalMessage[] = [
      { content: 'u1', createdAt: 1, id: 'u1', role: 'user' },
      { content: 'a1', createdAt: 2, id: 'a1', role: 'assistant' },
      { content: 'u2', createdAt: 3, id: 'u2', role: 'user' },
      { content: 'a2', createdAt: 4, id: 'a2', role: 'assistant' },
      { content: 'u3', createdAt: 5, id: 'u3', role: 'user' },
      { content: 'a3', createdAt: 6, id: 'a3', role: 'assistant' },
    ];

    const res = await harness.runTurn({
      contextAttachments: [
        {
          content: longBody,
          id: 'custom-long-skill',
          kind: 'skill',
          label: '超长技能',
        },
      ],
      input: '搭建带分页的列表页',
      messages: history,
      mode: 'agent',
      model: 'DeepSeek-V4.1-Flash-1214-Event',
      provider,
    });

    // 首轮 system prompt 应包含完整 >2600 字 pinned 技能正文且不被截断
    const req1Sys = adapter.capturedRequests[0][0].content;
    expect(req1Sys).toContain('LONG_SKILL_START_');
    expect(req1Sys).toContain('_LONG_SKILL_END');
    expect(req1Sys).not.toContain('内容过长已截断');
    expect(req1Sys).toContain('可用领域技能目录');

    // 压缩后第二轮 system prompt 应重注入 table-pagination 与 custom-long-skill
    expect(res.trace.compactions).toBeGreaterThanOrEqual(1);
    const req2Sys = adapter.capturedRequests[1][0].content;
    expect(req2Sys).toContain('table-pagination');
    expect(req2Sys).toContain('_LONG_SKILL_END');

    // 校验压缩摘要保留已激活技能提示
    const summaryMsg = res.messages.find((m) =>
      m.content.includes('自动压缩摘要'),
    );
    expect(summaryMsg?.content).toContain('已激活技能：');
    expect(summaryMsg?.content).toContain('custom-long-skill');

    // custom-long-skill 虽然也被 load_skill 调用过，但绝不降级为 loaded
    expect(
      persistedSkills.find((s) => s.skillId === 'custom-long-skill')?.mode,
    ).toBe('pinned');
    expect(
      persistedSkills.find((s) => s.skillId === 'table-pagination')?.mode,
    ).toBe('loaded');
    expect(res.trace.loadedSkills).toContain('custom-long-skill');
    expect(res.trace.loadedSkills).toContain('table-pagination');
    expect(loadedEvents.some((e) => e.mode === 'pinned')).toBe(true);
    expect(loadedEvents.some((e) => e.mode === 'loaded')).toBe(true);
  });

  it('schema-patch 模式跳过 skillCatalog 但预注入显式 pinned Skill 正文', async () => {
    const skillRegistry = new SkillRegistry({
      builtinSkills: BUILTIN_SKILLS,
      store: new SkillStore({ storage: null }),
    });
    const adapter = createMockAdapter([
      () => [
        {
          delta:
            '[{"op":"add","path":"/schemas/0/children/-","value":{"id":"b1","type":"button","label":"确定"}}]',
          type: 'text_delta',
        },
        { type: 'done' },
      ],
    ]);
    const { harness, provider } = setupHarness(adapter, { skillRegistry });
    const res = await harness.runTurn({
      input: '加一个按钮',
      messages: [],
      mode: 'schema-patch',
      model: 'mock-model',
      pinnedSkillIds: ['modal-detail-ui'],
      provider,
    });
    expect(res.trace.status).toBe('completed');
    const sys = adapter.capturedRequests[0][0].content;
    expect(sys).not.toContain('可用领域技能目录');
    expect(sys).toContain('已激活技能规范');
    expect(sys).toContain('modal-detail-ui');
    expect(res.trace.loadedSkills).toEqual(['modal-detail-ui']);
  });

  it('跳过已禁用的 pinnedSkillIds 与压缩摘要中的禁用技能，但保留用户显式固定的 disableModelInvocation 技能', async () => {
    const skillRegistry = new SkillRegistry({
      builtinSkills: BUILTIN_SKILLS,
      hostSkills: [
        {
          body: 'MANUAL_ONLY_BODY_SENTINEL',
          id: 'manual-only-enabled',
          manifest: {
            description: '仅允许用户手动固定',
            disableModelInvocation: true,
            name: '手动技能',
          },
          source: 'host',
        },
        {
          body: 'DISABLED_INITIAL_SENTINEL',
          id: 'disabled-after-load',
          manifest: {
            description: '加载后被禁用',
            name: '禁用技能',
          },
          source: 'host',
        },
      ],
      store: new SkillStore({ storage: null }),
    });
    skillRegistry.setEnabled('form-validation', false);
    skillRegistry.setEnabled('disabled-after-load', false);

    const adapter = createMockAdapter([
      () => [
        {
          toolCall: { arguments: '{}', id: 'ov_1', name: 'get_page_overview' },
          type: 'tool_call',
        },
        {
          type: 'usage',
          usage: {
            completionTokens: 10,
            promptTokens: 99_000,
            totalTokens: 99_010,
          },
        },
        { type: 'done' },
      ],
      () => [{ delta: '完成', type: 'text_delta' }, { type: 'done' }],
    ]);

    const loadedEvents: string[] = [];
    const { harness, provider } = setupHarness(adapter, { skillRegistry });
    harness.subscribe((evt) => {
      if (evt.type === 'skill_loaded') {
        loadedEvents.push(evt.skillId);
      }
    });

    const history: CanonicalMessage[] = [
      { content: 'u1', createdAt: 1, id: 'u1', role: 'user' },
      { content: 'a1', createdAt: 2, id: 'a1', role: 'assistant' },
      { content: 'u2', createdAt: 3, id: 'u2', role: 'user' },
      { content: 'a2', createdAt: 4, id: 'a2', role: 'assistant' },
      { content: 'u3', createdAt: 5, id: 'u3', role: 'user' },
      { content: 'a3', createdAt: 6, id: 'a3', role: 'assistant' },
      { content: 'u4', createdAt: 7, id: 'u4', role: 'user' },
      { content: 'a4', createdAt: 8, id: 'a4', role: 'assistant' },
    ];

    const res = await harness.runTurn({
      contextAttachments: [
        {
          content: 'should skip disabled attachment',
          id: 'form-validation',
          kind: 'skill',
          label: '表单校验',
        },
      ],
      initialActiveSkills: [
        { loadedAt: 10, mode: 'loaded', skillId: 'disabled-after-load' },
      ],
      input: '检查技能过滤',
      messages: history,
      mode: 'agent',
      model: 'DeepSeek-V4.1-Flash-1214-Event',
      pinnedSkillIds: ['form-validation', 'manual-only-enabled'],
      provider,
    });

    expect(loadedEvents).toEqual(['manual-only-enabled']);
    expect(res.trace.loadedSkills).not.toContain('form-validation');
    expect(res.trace.loadedSkills).toContain('manual-only-enabled');

    const sys = adapter.capturedRequests[0][0].content;
    expect(sys).toContain('MANUAL_ONLY_BODY_SENTINEL');
    expect(sys).not.toContain('DISABLED_INITIAL_SENTINEL');

    // 压缩摘要仅保留仍启用的技能 ID
    const summaryMsg = res.messages.find((m) =>
      m.content.includes('自动压缩摘要'),
    );
    expect(summaryMsg).toBeDefined();
    expect(summaryMsg?.content).toContain('manual-only-enabled');
    expect(summaryMsg?.content).not.toContain('disabled-after-load');
    expect(summaryMsg?.content).not.toContain('form-validation');
  });

  it('resetPlan() 清空 planSteps 并发出 plan_updated([]) 事件', async () => {
    const adapter = createMockAdapter([
      () => [
        {
          toolCall: {
            arguments: JSON.stringify({
              steps: [{ id: 's1', status: 'in_progress', title: '步骤一' }],
            }),
            id: 'up_1',
            name: 'update_plan',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      () => [{ delta: '完成', type: 'text_delta' }, { type: 'done' }],
    ]);
    const events: HarnessEvent[] = [];
    const { harness, provider } = setupHarness(adapter);
    harness.subscribe((evt) => events.push(evt));

    await harness.runTurn({
      input: '创建计划',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });
    expect(harness.getPlan()).toHaveLength(1);

    harness.resetPlan();
    expect(harness.getPlan()).toEqual([]);
    const planEvents = events.filter((e) => e.type === 'plan_updated');
    expect(planEvents.at(-1)).toEqual({ steps: [], type: 'plan_updated' });
  });

  it('serialCalls 触发 pauseDecision 后立即中断，不再执行后续写/删工具并补齐 skipped 配对', async () => {
    const executed: string[] = [];
    const failWrite: AiToolDefinition = {
      description: '模拟失败的写工具',
      domain: 'canvas',
      execute: async () => {
        executed.push('fail_write');
        return { error: 'boom', ok: false };
      },
      name: 'fail_write',
      parameters: { properties: {}, type: 'object' },
      riskLevel: 'write',
    };
    const trailingWrite: AiToolDefinition = {
      description: '绝不应在暂停后执行',
      domain: 'canvas',
      execute: async () => {
        executed.push('trailing_write');
        return { data: { ok: true }, mutated: true, ok: true };
      },
      name: 'trailing_write',
      parameters: { properties: {}, type: 'object' },
      riskLevel: 'write',
    };

    const adapter = createMockAdapter([
      () => [
        {
          toolCall: { arguments: '{}', id: 'fw_1', name: 'fail_write' },
          type: 'tool_call',
        },
        {
          toolCall: { arguments: '{}', id: 'tw_1', name: 'trailing_write' },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      () => [{ delta: '已暂停收束', type: 'text_delta' }, { type: 'done' }],
    ]);

    const { harness, provider } = setupHarness(adapter, {
      budget: { maxConsecutiveErrors: 1 },
      extraTools: [failWrite, trailingWrite],
    });

    const res = await harness.runTurn({
      input: '连续写操作暂停测试',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });

    expect(res.trace.status).toBe('paused');
    expect(res.trace.stopReason).toBe('stalled');
    expect(executed).toEqual(['fail_write']);
    const skippedMsg = res.messages.find((m) => m.toolCallId === 'tw_1');
    expect(skippedMsg?.role).toBe('tool');
    expect(skippedMsg?.content).toContain('skipped');
  });

  it('连续分批保持 write-then-read 顺序屏障且只读批次并发受限于 8', async () => {
    const timeline: string[] = [];
    let inFlight = 0;
    let peakInFlight = 0;

    const barrierWrite: AiToolDefinition = {
      description: '写屏障工具',
      domain: 'canvas',
      execute: async () => {
        timeline.push('write_start');
        await new Promise((r) => setTimeout(r, 15));
        timeline.push('write_end');
        return { data: { written: true }, mutated: true, ok: true };
      },
      name: 'barrier_write',
      parameters: { properties: {}, type: 'object' },
      riskLevel: 'write',
    };
    const slowRead: AiToolDefinition = {
      description: '慢只读工具',
      domain: 'canvas',
      execute: async (args) => {
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        timeline.push(`read_start_${args.idx}`);
        await new Promise((r) => setTimeout(r, 20));
        inFlight -= 1;
        return { data: { idx: args.idx }, ok: true };
      },
      name: 'slow_read',
      parameters: {
        properties: { idx: { type: 'number' } },
        type: 'object',
      },
      riskLevel: 'read',
    };

    const readCalls = Array.from({ length: 12 }, (_, idx) => ({
      toolCall: {
        arguments: JSON.stringify({ idx }),
        id: `sr_${idx}`,
        name: 'slow_read',
      },
      type: 'tool_call' as const,
    }));

    const adapter = createMockAdapter([
      () => [
        {
          toolCall: { arguments: '{}', id: 'bw_1', name: 'barrier_write' },
          type: 'tool_call',
        },
        ...readCalls,
        { type: 'done' },
      ],
      () => [
        { delta: '顺序与并发测试完成', type: 'text_delta' },
        { type: 'done' },
      ],
    ]);

    const { harness, provider } = setupHarness(adapter, {
      extraTools: [barrierWrite, slowRead],
    });

    const res = await harness.runTurn({
      input: '写后读并发上限测试',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });

    expect(res.trace.stopReason).toBe('end_turn');
    expect(timeline.indexOf('write_end')).toBeLessThan(
      timeline.indexOf('read_start_0'),
    );
    expect(peakInFlight).toBeLessThanOrEqual(8);
    expect(peakInFlight).toBeGreaterThan(1);
    const toolMsgs = res.messages.filter((m) => m.role === 'tool');
    expect(toolMsgs[0].toolCallId).toBe('bw_1');
    expect(toolMsgs).toHaveLength(13);
  });

  it('runWithTimeout 创建并中止子 AbortController 使慢工具收到信号取消', async () => {
    let signalAborted = false;
    const hangingTool: AiToolDefinition = {
      description: '挂起工具',
      domain: 'canvas',
      execute: async (_args, ctx) =>
        new Promise((resolve) => {
          ctx.signal?.addEventListener(
            'abort',
            () => {
              signalAborted = true;
              resolve({ error: 'aborted by timeout', ok: false });
            },
            { once: true },
          );
        }),
      name: 'hanging_tool',
      parameters: { properties: {}, type: 'object' },
      riskLevel: 'read',
    };

    const adapter = createMockAdapter([
      () => [
        {
          toolCall: { arguments: '{}', id: 'ht_1', name: 'hanging_tool' },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      () => [{ delta: '超时已处理', type: 'text_delta' }, { type: 'done' }],
    ]);

    const { harness, provider, traceCollector } = setupHarness(adapter, {
      extraTools: [hangingTool],
      toolTimeoutMs: 40,
    });

    const res = await harness.runTurn({
      input: '超时中止测试',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });

    expect(signalAborted).toBe(true);
    expect(traceCollector.listAudits()[0].status).toBe('timeout');
    expect(res.trace.stopReason).toBe('end_turn');
  });

  it('verificationFeedback 注入一次后立即清除，不泄漏到后续无关轮次', async () => {
    const adapter = createMockAdapter([
      // Turn 1: 添加按钮（将触发一次写后自检，因为空按钮可能无警告则手动构造一个含坏引用的写工具）
      () => [
        {
          toolCall: {
            arguments: '{"type":"button","targetId":"root","label":"坏按钮"}',
            id: 'bad_1',
            name: 'inject_bad_node',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      // Turn 2: 无工具 -> 触发自检警告并注入 verificationFeedback
      () => [
        { delta: '尝试回复前先自检', type: 'text_delta' },
        { type: 'done' },
      ],
      // Turn 3: 看到警告后修复
      () => [
        {
          toolCall: { arguments: '{}', id: 'fix_node_1', name: 'fix_bad_node' },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      // Turn 4: 再次无工具 -> 此时不应残留上一轮的 verificationFeedback
      () => [{ delta: '已修复完成', type: 'text_delta' }, { type: 'done' }],
    ]);

    let pageRef: null | PageSchema = null;
    const injectBad: AiToolDefinition = {
      description: '写入带重复 ID 节点的坏 schema',
      domain: 'canvas',
      execute: async (_args, ctx) => {
        pageRef = ctx.getPageSchema();
        pageRef.schemas[0].children = [
          { id: 'dup', label: 'A', props: {}, type: 'button' },
          { id: 'dup', label: 'B', props: {}, type: 'button' },
        ];
        return { data: { injected: true }, mutated: true, ok: true };
      },
      name: 'inject_bad_node',
      parameters: { properties: {}, type: 'object' },
      riskLevel: 'write',
    };
    const fixBad: AiToolDefinition = {
      description: '修复重复 ID',
      domain: 'canvas',
      execute: async () => {
        if (pageRef?.schemas[0].children?.[1]) {
          pageRef.schemas[0].children[1].id = 'dup_2';
        }
        return { data: { fixed: true }, mutated: true, ok: true };
      },
      name: 'fix_bad_node',
      parameters: { properties: {}, type: 'object' },
      riskLevel: 'write',
    };

    const { harness, provider } = setupHarness(adapter, {
      extraTools: [injectBad, fixBad],
    });

    await harness.runTurn({
      input: '写入并自检修复',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });

    // Turn 3 (capturedRequests[2]) 的尾部临时上下文应包含自检警告；system 保持稳定；Turn 4 (capturedRequests[3]) 不应再包含
    const req2 = adapter.capturedRequests[2];
    const req3 = adapter.capturedRequests[3];
    expect(req2[0].content).not.toContain('自检发现');
    expect(req2[req2.length - 1].role).toBe('user');
    expect(req2[req2.length - 1].content).toContain('dup');
    expect(req3[0].content).not.toContain('自检发现');
    expect(req3[req3.length - 1].content).not.toContain('自检发现');
  });

  it('同回合多个 nudge 累加注入 system prompt 而不互相覆盖', async () => {
    const failTool: AiToolDefinition = {
      description: '报错工具',
      domain: 'canvas',
      execute: async () => ({ error: 'err', ok: false }),
      name: 'always_fail',
      parameters: { properties: {}, type: 'object' },
      riskLevel: 'write',
    };

    const adapter = createMockAdapter([
      // Turn 1: 首次调用 always_fail（触发 error nudge）
      () => [
        {
          toolCall: { arguments: '{}', id: 'af_1', name: 'always_fail' },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      // Turn 2: maxTurns=3，剩余 1 轮触发 approaching_budget nudge；同轮重复调用 always_fail 会产生 repeat_call nudge
      () => [
        {
          toolCall: { arguments: '{}', id: 'af_2', name: 'always_fail' },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      // Turn 3: 同一轮 system prompt 应同时包含 error nudge 或 approaching_budget + repeat_call
      () => [{ delta: '结束', type: 'text_delta' }, { type: 'done' }],
    ]);

    const { harness, provider } = setupHarness(adapter, {
      budget: {
        maxConsecutiveErrors: 5,
        maxRepeatInterventions: 2,
        maxTurns: 4,
        softWrapUpTurnsLeft: 2,
      },
      extraTools: [failTool],
    });

    // 手动先让 Turn 1 报错、Turn 2 同时触发 repeat_call 与 approaching_budget
    const events: HarnessEvent[] = [];
    harness.subscribe((e) => events.push(e));
    await harness.runTurn({
      input: '多 nudge 累加测试',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });

    const req2 = adapter.capturedRequests[2];
    const turn3Tail = req2[req2.length - 1].content;
    expect(req2[0].content).not.toContain('本段仅剩');
    expect(turn3Tail).toContain('本段仅剩');
    expect(turn3Tail).toContain('完全相同的参数');
  });

  it('cONTEXT_WINDOW_EXCEEDED 触发一次强压并重试一次，再次溢出则报错不死循环', async () => {
    let callCount = 0;
    const adapter: ProviderAdapter = {
      protocol: 'openai-chat',
      async *streamChat() {
        callCount += 1;
        if (callCount === 1) {
          throw new Error(
            'HTTP 400: maximum context length exceeded (context_length_exceeded)',
          );
        }
        yield { delta: '强压后重试成功', type: 'text_delta' };
        yield { type: 'done' };
      },
      listModels: async () => [],
    };

    const events: HarnessEvent[] = [];
    const { harness, provider } = setupHarness(adapter);
    harness.subscribe((e) => events.push(e));

    const history: CanonicalMessage[] = Array.from({ length: 8 }, (_, i) => ({
      content:
        i % 2 === 0
          ? `用户长消息_${i}_${'x'.repeat(200)}`
          : `助手回复_${i}_${'y'.repeat(200)}`,
      createdAt: i + 1,
      id: `m_${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
    }));

    const res = await harness.runTurn({
      input: '触发溢出恢复',
      messages: history,
      mode: 'agent',
      model: 'mock-model',
      provider,
    });

    expect(callCount).toBe(2);
    expect(res.trace.status).toBe('completed');
    expect(res.trace.compactions).toBe(1);
    expect(events.some((e) => e.type === 'compaction_triggered')).toBe(true);
    expect(events.some((e) => e.type === 'compaction_state')).toBe(true);
    expect(res.compactionState).toBeDefined();
    expect(res.messages.some((m) => m.content.includes('强压后重试成功'))).toBe(
      true,
    );

    // 持续溢出：最多重试 1 次后失败
    let failCount = 0;
    const alwaysOverflowAdapter: ProviderAdapter = {
      protocol: 'openai-chat',
      async *streamChat() {
        failCount += 1;
        throw new Error('HTTP 400: context_length_exceeded');
        yield { delta: '', type: 'text_delta' } as ProviderStreamEvent;
      },
      listModels: async () => [],
    };
    const failing = setupHarness(alwaysOverflowAdapter);
    const failRes = await failing.harness.runTurn({
      input: '持续溢出测试',
      messages: history,
      mode: 'agent',
      model: 'mock-model',
      provider: failing.provider,
    });
    expect(failCount).toBe(2);
    expect(failRes.trace.status).toBe('failed');
  });

  it('瞬态 429 错误在无可见输出前按 backoff 自动重试成功', async () => {
    let attempts = 0;
    const adapter: ProviderAdapter = {
      protocol: 'openai-chat',
      async *streamChat() {
        attempts += 1;
        if (attempts <= 2) {
          const err = Object.assign(new Error('HTTP 429: rate limit'), {
            retryAfterMs: 10,
            status: 429,
          });
          throw err;
        }
        yield { delta: '重试后成功', type: 'text_delta' };
        yield { type: 'done' };
      },
      listModels: async () => [],
    };

    const { harness, provider } = setupHarness(adapter);
    const res = await harness.runTurn({
      input: '测试 429 重试',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });

    expect(attempts).toBe(3);
    expect(res.trace.status).toBe('completed');
    expect(res.messages.some((m) => m.content.includes('重试后成功'))).toBe(
      true,
    );
  });

  it('steer/followup 双队列：steer 下一步注入并重置重复计数，followup 独立管理与取消', async () => {
    const adapter = createMockAdapter([
      // Turn 1: 执行只读工具，并在工具执行期间插入 steer
      () => [
        {
          toolCall: { arguments: '{}', id: 'st_1', name: 'steer_hook' },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      // Turn 2: 应看到用户 steer 消息
      () => [
        { delta: '已按插话方向调整', type: 'text_delta' },
        { type: 'done' },
      ],
    ]);

    let harnessRef: AgentHarness | null = null;
    const steerHook: AiToolDefinition = {
      description: '在执行期间注入 steer',
      domain: 'canvas',
      execute: async () => {
        harnessRef?.steer('请改为使用卡片布局');
        return { data: { ok: true }, ok: true };
      },
      name: 'steer_hook',
      parameters: { properties: {}, type: 'object' },
      riskLevel: 'read',
    };

    const events: HarnessEvent[] = [];
    const { harness, provider } = setupHarness(adapter, {
      extraTools: [steerHook],
    });
    harnessRef = harness;
    harness.subscribe((e) => events.push(e));

    const f1 = harness.followup('结束后补充页脚');
    const f2 = harness.followup('稍后取消我');
    expect(harness.getQueuedInputs()).toHaveLength(2);
    expect(harness.cancelQueuedInput(f2.id)).toBe(true);
    expect(harness.cancelQueuedInput('nonexistent')).toBe(false);
    expect(harness.getQueuedInputs().map((i) => i.id)).toEqual([f1.id]);

    const res = await harness.runTurn({
      input: '初始请求',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });

    expect(res.trace.status).toBe('completed');
    expect(
      res.messages.some(
        (m) => m.role === 'user' && m.content === '请改为使用卡片布局',
      ),
    ).toBe(true);
    expect(
      adapter.capturedRequests[1].some((m) =>
        m.content.includes('请改为使用卡片布局'),
      ),
    ).toBe(true);
    // followup 不应在当前 turn 中被消费
    const drained = harness.drainFollowupInputs();
    expect(drained.map((i) => i.id)).toEqual([f1.id]);
    expect(harness.getQueuedInputs()).toEqual([]);
    expect(events.some((e) => e.type === 'queue_updated')).toBe(true);
  });

  it('compactNow() 支持手动压缩、LLM 摘要模式及非破坏性 compactionState 投影', async () => {
    const adapter = createMockAdapter([
      // compactNow LLM summarizer call
      () => [
        {
          delta:
            '1. 用户目标与约束：搭建表单\n2. 已完成修改：无\n3. 关键决策：无\n4. 未解决校验问题：无\n5. 待办下一步：添加输入框\n6. 活跃技能：无',
          type: 'text_delta',
        },
        { type: 'done' },
      ],
      // runTurn with projected compactionState
      () => [{ delta: '续聊成功', type: 'text_delta' }, { type: 'done' }],
    ]);

    const { harness, provider } = setupHarness(adapter);
    const fullHistory: CanonicalMessage[] = Array.from(
      { length: 10 },
      (_, i) => ({
        content:
          i % 2 === 0
            ? `需求消息_${i}_${'长内容'.repeat(60)}`
            : `回复消息_${i}_${'细节描述'.repeat(60)}`,
        createdAt: i + 1,
        id: `hist_${i}`,
        role: i % 2 === 0 ? 'user' : 'assistant',
      }),
    );
    const origLength = fullHistory.length;

    const compacted = await harness.compactNow(fullHistory, {
      model: 'mock-model',
      provider,
    });
    expect(compacted.compacted).toBe(true);
    expect(compacted.mode).toBe('llm');
    expect(compacted.compactionState).toBeDefined();
    expect(harness.getLastCompactionState()?.id).toBe(
      compacted.compactionState?.id,
    );
    expect(harness.getContextPressure()).toBeDefined();

    // 使用 compactionState 运行下一轮：绝不修改 caller 的 fullHistory
    const turn = await harness.runTurn({
      compactionState: compacted.compactionState,
      input: '继续添加输入框',
      messages: fullHistory,
      mode: 'agent',
      model: 'mock-model',
      provider,
    });
    expect(fullHistory).toHaveLength(origLength);
    expect(turn.trace.status).toBe('completed');
    expect(turn.compactionState?.id).toBe(compacted.compactionState?.id);
    expect(
      adapter.capturedRequests[1].some((m) =>
        m.content.includes('用户目标与约束：搭建表单'),
      ),
    ).toBe(true);
  });

  it('压缩后 pinned 技能保留完整正文，loaded 技能降级为轻量摘要', async () => {
    const pinnedBody = `PINNED_FULL_BODY_${'P'.repeat(200)}`;
    const loadedBody = `LOADED_FULL_BODY_${'L'.repeat(200)}`;
    const skillRegistry = new SkillRegistry({
      builtinSkills: [],
      hostSkills: [
        {
          body: pinnedBody,
          id: 'pinned-skill',
          manifest: { description: '固定技能', name: '固定技能' },
          source: 'host',
        },
        {
          body: loadedBody,
          id: 'loaded-skill',
          manifest: { description: '按需加载技能', name: '加载技能' },
          source: 'host',
        },
      ],
      store: new SkillStore({ storage: null }),
    });

    const adapter = createMockAdapter([
      () => [
        {
          toolCall: { arguments: '{}', id: 'ov_c', name: 'get_page_overview' },
          type: 'tool_call',
        },
        {
          type: 'usage',
          usage: {
            completionTokens: 10,
            promptTokens: 99_000,
            totalTokens: 99_010,
          },
        },
        { type: 'done' },
      ],
      () => [{ delta: '压缩后完成', type: 'text_delta' }, { type: 'done' }],
    ]);

    const { harness, provider } = setupHarness(adapter, { skillRegistry });
    const history: CanonicalMessage[] = Array.from({ length: 8 }, (_, i) => ({
      content: `msg_${i}`,
      createdAt: i + 1,
      id: `cm_${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
    }));

    const res = await harness.runTurn({
      initialActiveSkills: [
        { loadedAt: 1, mode: 'loaded', skillId: 'loaded-skill' },
      ],
      input: '触发压缩并检查技能降级',
      messages: history,
      mode: 'agent',
      model: 'DeepSeek-V4.1-Flash-1214-Event',
      pinnedSkillIds: ['pinned-skill'],
      provider,
    });

    expect(res.trace.compactions).toBeGreaterThanOrEqual(1);
    const req2Sys = adapter.capturedRequests[1][0].content;
    expect(req2Sys).toContain(pinnedBody);
    expect(req2Sys).not.toContain(loadedBody);
    expect(req2Sys).toContain('loaded-skill');
    expect(req2Sys).toContain('load_skill("loaded-skill")');
  });

  it('同长度 schema 变更通过 digest hash 被识别为进展而不误触发 stall', async () => {
    let pageRef: null | PageSchema = null;
    const sameLenWrite: AiToolDefinition = {
      description: '同长度修改节点标签',
      domain: 'canvas',
      execute: async (args, ctx) => {
        pageRef = ctx.getPageSchema();
        pageRef.schemas[0].label = String(args.label);
        return { data: { label: args.label }, mutated: false, ok: true };
      },
      name: 'same_len_write',
      parameters: {
        properties: { label: { type: 'string' } },
        type: 'object',
      },
      riskLevel: 'read',
    };

    const adapter = createMockAdapter([
      () => [
        {
          toolCall: {
            arguments: '{"label":"AA"}',
            id: 'sl_1',
            name: 'same_len_write',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      () => [
        {
          toolCall: {
            arguments: '{"label":"BB"}',
            id: 'sl_2',
            name: 'same_len_write',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      () => [{ delta: '变更完成', type: 'text_delta' }, { type: 'done' }],
    ]);

    const { harness, provider } = setupHarness(adapter, {
      budget: { maxStallTurns: 1 },
      extraTools: [sameLenWrite],
    });

    const res = await harness.runTurn({
      input: '同长度变更',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });

    expect(res.trace.status).toBe('completed');
    expect(res.trace.stallCount).toBe(0);
  });

  it('p2-02: context_pressure 使用 windowRatio 作为 usageRatio 并暴露 budgetRatio/usableBudgetTokens/usedTokens', async () => {
    const adapter = createMockAdapter([
      () => [
        {
          type: 'usage',
          usage: {
            cachedTokens: 2000,
            completionTokens: 50,
            promptTokens: 10_000,
            totalTokens: 10_050,
          },
        },
        { delta: 'ok', type: 'text_delta' },
        { type: 'done' },
      ],
    ]);
    const { harness, provider } = setupHarness(adapter);
    const res = await harness.runTurn({
      input: '检查压力口径',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });
    const pressure = res.contextPressure;
    expect(pressure).toBeDefined();
    if (!pressure) {
      throw new Error('expected contextPressure to be defined');
    }
    expect(pressure.usedTokens).toBe(10_000);
    expect(pressure.windowRatio).toBeCloseTo(
      10_000 / pressure.contextWindow,
      6,
    );
    expect(pressure.usageRatio).toBeCloseTo(pressure.windowRatio ?? 0, 6);
    expect(pressure.usableBudgetTokens).toBeGreaterThan(0);
    expect(pressure.budgetRatio).toBeCloseTo(
      10_000 / (pressure.usableBudgetTokens ?? 1),
      6,
    );
    expect(pressure.budgetRatio ?? 0).toBeGreaterThan(
      pressure.windowRatio ?? 0,
    );
  });

  it('p2-02: compactNow 剪枝超大最近工具输出、渐进式再次压缩、累计 count 与 resetCompactionState()', async () => {
    const adapter = createMockAdapter([]);
    const { harness } = setupHarness(adapter);
    const hugeToolContent = JSON.stringify({
      ok: true,
      rows: Array.from({ length: 400 }, (_, i) => ({
        desc: '非常长的工具输出明细文本用于测试压缩剪枝效果',
        id: i,
      })),
    });
    const history: CanonicalMessage[] = [
      { content: '第1轮需求', createdAt: 1, id: 'u1', role: 'user' },
      { content: '第1轮回复', createdAt: 2, id: 'a1', role: 'assistant' },
      { content: '第2轮需求', createdAt: 3, id: 'u2', role: 'user' },
      { content: '第2轮回复', createdAt: 4, id: 'a2', role: 'assistant' },
      { content: '第3轮需求', createdAt: 5, id: 'u3', role: 'user' },
      {
        content: '',
        createdAt: 6,
        id: 'a3',
        role: 'assistant',
        toolCalls: [
          { arguments: '{}', id: 'tc_big_1', name: 'get_page_overview' },
        ],
      },
      {
        content: hugeToolContent,
        createdAt: 7,
        id: 't3',
        role: 'tool',
        toolCallId: 'tc_big_1',
        toolName: 'get_page_overview',
      },
      {
        content: '第3轮完成',
        createdAt: 8,
        id: 'a3_done',
        role: 'assistant',
      },
    ];

    const first = await harness.compactNow(history, {
      compactionsCount: 2,
      modelLimits: {
        contextWindow: 12_000,
        maxOutputTokens: 2048,
      },
      useLlm: false,
    });
    expect(first.compacted).toBe(true);
    expect(first.prunedCount).toBeGreaterThanOrEqual(1);
    expect(first.beforeTokens).toBeGreaterThan(first.afterTokens ?? 0);
    expect(first.savedTokens).toBe(
      (first.beforeTokens ?? 0) - (first.afterTokens ?? 0),
    );
    expect(harness.getContextPressure()?.compactions).toBe(3);
    expect(first.compactionState).toBeDefined();

    const second = await harness.compactNow(history, {
      compactionsCount: 3,
      compactionState: first.compactionState,
      modelLimits: {
        contextWindow: 12_000,
        maxOutputTokens: 2048,
      },
      useLlm: false,
    });
    expect(second.compacted).toBe(true);
    expect(second.messages.length).toBeLessThanOrEqual(first.messages.length);
    expect(harness.getContextPressure()?.compactions).toBe(4);

    harness.resetCompactionState();
    expect(harness.getLastCompactionState()).toBeUndefined();
    expect(harness.getContextPressure()).toBeUndefined();
  });

  it('p2-01: 系统提示词前缀跨画布变更保持字节一致，易变快照仅追加在请求尾部临时消息中', async () => {
    const adapter = createMockAdapter([
      () => [
        {
          toolCall: {
            arguments: JSON.stringify({
              node: { label: '按钮1', type: 'button' },
              position: 'in',
              targetId: 'root',
            }),
            id: 'add_1',
            name: 'add_node',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      () => [{ delta: '已添加按钮', type: 'text_delta' }, { type: 'done' }],
    ]);
    const { harness, provider } = setupHarness(adapter);
    const res = await harness.runTurn({
      input: '加一个按钮',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });
    expect(res.trace.status).toBe('completed');
    const req1 = adapter.capturedRequests[0];
    const req2 = adapter.capturedRequests[1];
    expect(req1[0].role).toBe('system');
    expect(req2[0].role).toBe('system');
    // 系统前缀字节级完全一致（不含画布快照）
    expect(req2[0].content).toBe(req1[0].content);
    expect(req1[0].content).not.toContain('当前画布状态快照');
    // 尾部临时 user 消息反映最新节点数量变化
    expect(req1[req1.length - 1].content).toContain('节点总数: 1');
    expect(req2[req2.length - 1].role).toBe('user');
    expect(req2[req2.length - 1].content).toContain('节点总数: 2');
    // 持久会话历史未被污染
    expect(
      res.messages.some((m) => m.content.includes('当前画布状态快照')),
    ).toBe(false);
  });

  it('p3-03: 工具耗时使用 performance.now() 保留 1 位小数，被拒/跳过工具保持为 0', async () => {
    let fakeNow = 100;
    const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => {
      const cur = fakeNow;
      fakeNow += 12.36;
      return cur;
    });
    try {
      const adapter = createMockAdapter([
        () => [
          {
            toolCall: {
              arguments: '{}',
              id: 'perf_ok',
              name: 'get_page_overview',
            },
            type: 'tool_call',
          },
          {
            toolCall: {
              arguments: '{"name":"keepMe"}',
              id: 'perf_deny',
              name: 'delete_var',
            },
            type: 'tool_call',
          },
          { type: 'done' },
        ],
        () => [{ delta: '完成', type: 'text_delta' }, { type: 'done' }],
      ]);
      const { harness, provider, traceCollector } = setupHarness(adapter, {
        requestApproval: async () => 'deny',
      });
      const res = await harness.runTurn({
        input: '测试耗时精度',
        messages: [],
        mode: 'agent',
        model: 'mock-model',
        provider,
      });
      const okToolMsg = res.messages.find((m) => m.toolCallId === 'perf_ok');
      const denyToolMsg = res.messages.find(
        (m) => m.toolCallId === 'perf_deny',
      );
      expect(okToolMsg?.toolDurationMs).toBe(12.4);
      expect(denyToolMsg?.toolDurationMs).toBe(0);
      const audits = traceCollector.listAudits();
      expect(audits.find((a) => a.toolCallId === 'perf_ok')?.durationMs).toBe(
        12.4,
      );
      expect(audits.find((a) => a.toolCallId === 'perf_deny')?.durationMs).toBe(
        0,
      );
    } finally {
      perfSpy.mockRestore();
    }
  });

  it('压缩前按需 load_skill 不重复注入 messages[0] 以稳定 Prompt Cache，且按激活技能门控 ownerSkillId 工具 Schema', async () => {
    const skillRegistry = new SkillRegistry({
      builtinSkills: BUILTIN_SKILLS,
      store: new SkillStore({ storage: null }),
    });
    const gatedTool: AiToolDefinition = {
      description: 'ui-ux 专属工具',
      domain: 'skill',
      execute: () => ({ data: { ok: true }, ok: true }),
      name: 'ui_ux_search',
      ownerSkillId: 'ui-ux-pro-max',
      parameters: { properties: {}, type: 'object' },
      riskLevel: 'read',
    };

    const adapter = createMockAdapter([
      // Turn 1: 调用 load_skill('table-pagination')
      () => [
        {
          toolCall: {
            arguments: '{"name":"table-pagination"}',
            id: 'ls_tp',
            name: 'load_skill',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      // Turn 2: 激活 ui-ux-pro-max
      () => [
        {
          toolCall: {
            arguments: '{"name":"ui-ux-pro-max"}',
            id: 'ls_ux',
            name: 'load_skill',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      // Turn 3: 完成
      () => [{ delta: '完成', type: 'text_delta' }, { type: 'done' }],
    ]);

    const { harness, provider } = setupHarness(adapter, {
      extraTools: [gatedTool],
      skillRegistry,
    });
    await harness.runTurn({
      input: '构建列表页',
      messages: [],
      mode: 'agent',
      model: 'glm-5.3-flash',
      provider,
    });

    // Turn 1 & Turn 2 的 messages[0] 保持字节一致（未重复把 loaded 技能正文塞进 system prompt）
    expect(adapter.capturedRequests[1][0].content).toBe(
      adapter.capturedRequests[0][0].content,
    );
    // ui_ux_search 在未激活 ui-ux-pro-max 前被门控省略，加载后立即可用
    expect(adapter.capturedToolNames[0]).not.toContain('ui_ux_search');
    expect(adapter.capturedToolNames[1]).not.toContain('ui_ux_search');
    expect(adapter.capturedToolNames[2]).toContain('ui_ux_search');
  });

  it('写后自检修复轮自动关闭 thinkingEnabled，自动续跑段跳过冗余 wrap-up 且单轮多写合并历史', async () => {
    const commitTurnHistory = vi.fn();
    const adapter = createMockAdapter([
      // Turn 1: 写入两个带错误占位文本的按钮/节点 + 触发自检（写一个含废弃 props.rules 的节点）
      () => [
        {
          toolCall: {
            arguments:
              '{"targetId":"root","node":{"id":"m_1","type":"modal","label":"模态框","props":{}}}',
            id: 'add_1',
            name: 'add_node',
          },
          type: 'tool_call',
        },
        {
          toolCall: {
            arguments: '{"name":"a","value":1}',
            id: 'var_1',
            name: 'upsert_var',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      // Turn 2: 无工具调用 -> 触发 workspaceVerifier 发现占位标题与孤立弹窗 -> 进入 repairAttempts=1
      () => [{ delta: '已添加', type: 'text_delta' }, { type: 'done' }],
      // Turn 3 (repair turn): thinkingEnabled 应自动关闭为 false
      () => [{ delta: '已修复', type: 'text_delta' }, { type: 'done' }],
    ]);

    const { bridge, harness, provider } = setupHarness(adapter, {
      commitTurnHistory,
    });
    await harness.runTurn({
      input: '添加一个弹窗',
      messages: [],
      mode: 'agent',
      model: 'glm-5.3-flash',
      provider,
      thinkingEnabled: true,
    });

    expect(adapter.capturedThinking[0]).toBe(true);
    expect(adapter.capturedThinking[1]).toBe(true);
    expect(adapter.capturedThinking[2]).toBe(false);
    // 单轮内两次写操作合并为一次 commitTurnHistory
    expect(commitTurnHistory).toHaveBeenCalledTimes(1);
    expect(bridge.pushHistory).not.toHaveBeenCalled();

    // 验证 hasAutoContinueBudget=true 且仍有未完成计划时，budget_exhausted 跳过冗余 wrap-up 请求
    const autoAdapter = createMockAdapter([
      () => [
        {
          toolCall: {
            arguments:
              '{"steps":[{"id":"s1","title":"搭建表格","status":"in_progress"}]}',
            id: 'plan_1',
            name: 'update_plan',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
    ]);
    const autoSetup = setupHarness(autoAdapter, {
      budget: { maxTurns: 1 },
    });
    const paused = await autoSetup.harness.runTurn({
      hasAutoContinueBudget: true,
      input: '复杂构建',
      messages: [],
      mode: 'agent',
      model: 'glm-5.3-flash',
      provider: autoSetup.provider,
    });
    expect(paused.stopReason).toBe('budget_exhausted');
    // 仅发起了 1 次模型请求，没有额外的 executeWrapUpTurn 请求
    expect(autoAdapter.capturedRequests).toHaveLength(1);
  });

  it('P0 #8 & P2 #3: initialActiveSkills 的 loaded 技能压缩前不丢失、prune 豁免 load_skill 且禁用技能过滤其专属工具', async () => {
    const skillRegistry = new SkillRegistry({
      builtinSkills: BUILTIN_SKILLS,
      hostSkills: [
        {
          body: `SEEDED_LOADED_BODY_${'X'.repeat(600)}`,
          id: 'seeded-loaded-skill',
          manifest: { description: '预注入技能', name: '预注入技能' },
          source: 'host',
        },
        {
          body: `PRUNE_PROTECTED_BODY_${'Y'.repeat(600)}`,
          id: 'prune-protected-skill',
          manifest: { description: '防剪枝技能', name: '防剪枝技能' },
          source: 'host',
        },
      ],
      store: new SkillStore({ storage: null }),
    });
    const gatedTool: AiToolDefinition = {
      description: 'ui-ux 专属工具',
      domain: 'skill',
      execute: () => ({ data: { ok: true }, ok: true }),
      name: 'ui_ux_search',
      ownerSkillId: 'ui-ux-pro-max',
      parameters: { properties: {}, type: 'object' },
      riskLevel: 'read',
    };

    const adapter = createMockAdapter([
      // Turn 1: 加载 prune-protected-skill
      () => [
        {
          toolCall: {
            arguments: '{"name":"prune-protected-skill"}',
            id: 'ls_prot',
            name: 'load_skill',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      // Turn 2: 禁用 ui-ux-pro-max 后检查工具列表并完成
      () => [{ delta: '完成', type: 'text_delta' }, { type: 'done' }],
    ]);

    const { harness, provider } = setupHarness(adapter, {
      extraTools: [gatedTool],
      skillRegistry,
    });
    // 预先禁用 ui-ux-pro-max，即便传入 initialActiveSkills 也不应暴露 ui_ux_search
    skillRegistry.setEnabled('ui-ux-pro-max', false);

    const res = await harness.runTurn({
      initialActiveSkills: [
        { loadedAt: 1, mode: 'loaded', skillId: 'seeded-loaded-skill' },
        { loadedAt: 2, mode: 'loaded', skillId: 'ui-ux-pro-max' },
      ],
      input: '检查技能保留与工具过滤',
      messages: [],
      mode: 'agent',
      model: 'glm-5.3-flash',
      provider,
    });

    // initialActiveSkills 中无对话工具返回的 loaded 技能在压缩前仍应注入 messages[0]
    expect(adapter.capturedRequests[0][0].content).toContain(
      'SEEDED_LOADED_BODY_',
    );
    // Turn 1 通过 load_skill 加载且工具返回完整的技能不重复塞入 Turn 2 messages[0]
    expect(adapter.capturedRequests[1][0].content).not.toContain(
      'PRUNE_PROTECTED_BODY_',
    );
    // 已禁用技能的专属工具不得出现在 tools 中
    expect(adapter.capturedToolNames[0]).not.toContain('ui_ux_search');
    expect(adapter.capturedToolNames[1]).not.toContain('ui_ux_search');
    // load_skill 返回体保留完整正文
    const loadSkillToolMsg = res.messages.find(
      (m) => m.toolCallId === 'ls_prot',
    );
    expect(loadSkillToolMsg?.content).toContain('PRUNE_PROTECTED_BODY_');
  });

  it('P0 #9 & P1 #2: deepseek-reasoner 修复轮不误关 thinking/不标 reasoningImplicit，且中途异常时 finally 仍提交已发生历史', async () => {
    const adapter = createMockAdapter([
      // Turn 1: 写入含占位标题的弹窗
      () => [
        {
          toolCall: {
            arguments:
              '{"targetId":"root","node":{"id":"m_r1","type":"modal","label":"模态框","props":{}}}',
            id: 'add_r1',
            name: 'add_node',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
      // Turn 2: 触发写后自检进入 repairAttempts = 1
      () => [
        { delta: '推理过程', type: 'reasoning_delta' },
        { delta: '已创建', type: 'text_delta' },
        { type: 'done' },
      ],
      // Turn 3 (repair turn): always-on 推理模型不应被关闭 thinkingEnabled
      () => [
        { delta: '修复推理', type: 'reasoning_delta' },
        { delta: '已修复', type: 'text_delta' },
        { type: 'done' },
      ],
    ]);
    const { harness, provider } = setupHarness(adapter);
    const res = await harness.runTurn({
      input: '创建弹窗',
      messages: [],
      mode: 'agent',
      model: 'deepseek-reasoner',
      provider: { ...provider, presetId: 'deepseek' },
      thinkingEnabled: true,
    });
    expect(adapter.capturedThinking[2]).toBe(true);
    const repairMsg = res.messages.find((m) => m.content === '已修复');
    expect(repairMsg?.reasoningImplicit).toBeUndefined();

    // 验证 P1 #2: 同一轮前序写工具成功、后续触发中止时 finally 仍提交 coalesced 历史
    const commitTurnHistory = vi.fn();
    let harnessRef: AgentHarness | null = null;
    const abortingTool: AiToolDefinition = {
      description: '模拟中途用户中止',
      domain: 'canvas',
      execute: () => {
        harnessRef?.abort();
        return { data: {}, ok: true };
      },
      name: 'trigger_abort_mid_turn',
      parameters: { properties: {}, type: 'object' },
      riskLevel: 'write',
    };
    const abortAdapter = createMockAdapter([
      () => [
        {
          toolCall: {
            arguments: '{"name":"v1","value":1}',
            id: 'w_ok',
            name: 'upsert_var',
          },
          type: 'tool_call',
        },
        {
          toolCall: {
            arguments: '{}',
            id: 'w_abort',
            name: 'trigger_abort_mid_turn',
          },
          type: 'tool_call',
        },
        {
          toolCall: {
            arguments: '{"name":"v2","value":2}',
            id: 'w_after',
            name: 'upsert_var',
          },
          type: 'tool_call',
        },
        { type: 'done' },
      ],
    ]);
    const abortSetup = setupHarness(abortAdapter, {
      commitTurnHistory,
      extraTools: [abortingTool],
    });
    harnessRef = abortSetup.harness;
    const abortRes = await abortSetup.harness.runTurn({
      input: '中途取消测试',
      messages: [],
      mode: 'agent',
      model: 'glm-5.3-flash',
      provider: abortSetup.provider,
    });
    expect(abortRes.stopReason).toBe('aborted');
    expect(commitTurnHistory).toHaveBeenCalledTimes(1);
  });
});
