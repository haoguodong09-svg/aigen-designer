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
    confirmPolicy?: 'ask-destructive' | 'ask-writes' | 'auto-session';
    maxToolRounds?: number;
    requestApproval?: () => Promise<'allow-once' | 'allow-session' | 'deny'>;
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
  const providerRegistry = new ProviderAdapterRegistry();
  providerRegistry.register(adapter);
  const checkpoints = new CheckpointManager();
  const permissions = new PermissionEngine(
    options?.confirmPolicy ?? 'ask-destructive',
  );
  const traceCollector = new TraceCollector();
  const harness = new AgentHarness({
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
    knowledgeBase,
    maxToolRounds: options?.maxToolRounds,
    permissions,
    providerRegistry,
    requestApproval: options?.requestApproval ?? (async () => 'allow-once'),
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

  it('重复工具调用指纹触发循环熔断', async () => {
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
    ]);
    const { harness, provider } = setupHarness(adapter);
    const res = await harness.runTurn({
      input: '死循环测试',
      messages: [],
      mode: 'agent',
      model: 'mock-model',
      provider,
    });
    expect(res.trace.status).toBe('failed');
    expect(res.trace.error).toContain('循环熔断');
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
});
