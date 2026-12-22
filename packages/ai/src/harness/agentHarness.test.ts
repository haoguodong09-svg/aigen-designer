import type {
  AiProviderConfig,
  CanonicalMessage,
  PageSchema,
} from '@aigen-designer/types';

import type { ProviderAdapter, ProviderStreamEvent } from '../providers/types';
import type { DesignerHostBridge } from '../tools/builtinTools';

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
    (req: { messages: CanonicalMessage[] }) => ProviderStreamEvent[]
  >,
): ProviderAdapter & { capturedRequests: CanonicalMessage[][] } {
  const capturedRequests: CanonicalMessage[][] = [];
  let idx = 0;
  return {
    capturedRequests,
    protocol: 'openai-chat',
    async *streamChat(request) {
      capturedRequests.push(request.messages.map((m) => ({ ...m })));
      const fn = scriptedTurns[idx++];
      if (!fn) {
        yield { delta: '默认完成', type: 'text_delta' };
        yield { type: 'done' };
        return;
      }
      for (const evt of fn({ messages: request.messages })) {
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
    confirmPolicy?: 'ask-destructive' | 'ask-writes' | 'auto-session';
    initialActiveSkills?: import('@aigen-designer/types').SkillActivation[];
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
            component: {} as any,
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
    maxToolRounds: options?.maxToolRounds,
    onActiveSkillsChange: options?.onActiveSkillsChange,
    permissions,
    pinnedSkillIds: options?.pinnedSkillIds,
    providerRegistry,
    requestApproval: options?.requestApproval ?? (async () => 'allow-once'),
    requestUserInput: options?.requestUserInput,
    skillRegistry: options?.skillRegistry,
    toolRegistry,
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
    // 验证软预算提醒注入了 system prompt 且未污染消息历史
    expect(adapter.capturedRequests[0][0].content).toContain('本段仅剩');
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
});
