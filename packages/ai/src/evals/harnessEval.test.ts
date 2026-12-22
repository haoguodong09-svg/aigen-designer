import type { AiProviderConfig, PageSchema } from '@aigen-designer/types';

import type { DesignerHostBridge } from '../tools/builtinTools';

import { describe, expect, it, vi } from 'vitest';

import { ComponentKnowledgeBase } from '../context/componentKnowledge';
import { AgentHarness } from '../harness/agentHarness';
import { CheckpointManager } from '../harness/checkpointManager';
import { PermissionEngine } from '../harness/permissionEngine';
import { TraceCollector } from '../harness/traceCollector';
import { ProviderAdapterRegistry } from '../providers/registry';
import { createBuiltinTools } from '../tools/builtinTools';
import { ToolRegistry } from '../tools/toolRegistry';

/**
 * 脚本化 Agent Eval 评测集：验证典型低代码场景端到端 Harness 行为
 */
describe('harness Eval Suite', () => {
  it('eval-1: Plan -> Add -> Verify -> Self-Repair 完整闭环', async () => {
    const pageSchema: PageSchema = {
      methods: {},
      reactiveRules: [],
      schemas: [
        { id: 'root', label: '页面', props: {}, type: 'page', children: [] },
      ],
      vars: {},
    };
    const bridge: DesignerHostBridge = {
      getComponentConfig: (type) =>
        type === 'input'
          ? {
              component: {} as any,
              config: { attribute: [], event: [] },
              defaultSchema: {
                input: true,
                label: '输入框',
                props: {},
                type: 'input',
              },
              groupName: '表单',
            }
          : undefined,
      pageSchema,
      pushHistory: vi.fn(),
      setSelectedNode: vi.fn(),
      state: { selectedNode: pageSchema.schemas[0] },
    };

    let step = 0;
    const providerRegistry = new ProviderAdapterRegistry();
    providerRegistry.register({
      protocol: 'openai-chat',
      async *streamChat() {
        step += 1;
        switch (step) {
          case 1: {
            yield {
              toolCall: {
                arguments: JSON.stringify({
                  steps: [
                    {
                      id: 's1',
                      status: 'in_progress',
                      title: '添加姓名输入框',
                    },
                    { id: 's2', status: 'pending', title: '配置联动规则' },
                  ],
                }),
                id: 'p1',
                name: 'update_plan',
              },
              type: 'tool_call',
            };
            yield {
              toolCall: {
                arguments: JSON.stringify({
                  field: 'userName',
                  label: '姓名',
                  targetId: 'root',
                  type: 'input',
                }),
                id: 'a1',
                name: 'add_node',
              },
              type: 'tool_call',
            };
            yield {
              toolCall: {
                arguments: JSON.stringify({
                  rule: {
                    effects: { disabled: true },
                    id: 'r1',
                    targetField: 'missing_field',
                  },
                }),
                id: 'l1',
                name: 'upsert_reactive_rule',
              },
              type: 'tool_call',
            };
            yield { type: 'done' };

            break;
          }
          case 2: {
            // Agent 完成声称 → 触发写后自检发现 missing_field 警告
            yield { delta: '初稿完成', type: 'text_delta' };
            yield { type: 'done' };

            break;
          }
          case 3: {
            // Agent 自愈修复联动目标字段
            yield {
              toolCall: {
                arguments: JSON.stringify({
                  rule: {
                    effects: { disabled: true },
                    id: 'r1',
                    targetField: 'userName',
                  },
                }),
                id: 'l2',
                name: 'upsert_reactive_rule',
              },
              type: 'tool_call',
            };
            yield { type: 'done' };

            break;
          }
          default: {
            yield {
              delta: '已修复联动目标字段并通过自检！',
              type: 'text_delta',
            };
            yield { type: 'done' };
          }
        }
      },
      listModels: async () => [],
    });

    const toolRegistry = new ToolRegistry();
    toolRegistry.registerAll(createBuiltinTools(bridge));
    const harness = new AgentHarness({
      checkpoints: new CheckpointManager(),
      getComponentConfig: bridge.getComponentConfig,
      getOverview: () => ({
        canvasMode: 'desktop',
        cssLength: 0,
        methodNames: [],
        nodeCount: 1 + (pageSchema.schemas[0].children?.length ?? 0),
        reactiveRuleCount: pageSchema.reactiveRules?.length ?? 0,
        selectedNode: null,
        varNames: [],
      }),
      getPageSchema: () => pageSchema,
      getSelectedNode: () => bridge.state.selectedNode,
      knowledgeBase: new ComponentKnowledgeBase(() => ({})),
      permissions: new PermissionEngine('ask-destructive'),
      providerRegistry,
      requestApproval: async () => 'allow-once',
      toolRegistry,
      traceCollector: new TraceCollector(),
    });

    const provider: AiProviderConfig = {
      apiKey: 'sk-eval',
      baseUrl: 'https://mock.local/v1',
      enabled: true,
      fetchedModels: [],
      id: 'eval',
      model: 'mock',
      name: 'Eval',
      protocol: 'openai-chat',
      useProxy: false,
    };

    const res = await harness.runTurn({
      input: '帮我加姓名输入框和联动规则',
      messages: [],
      mode: 'agent',
      model: 'mock',
      provider,
    });
    expect(res.trace.status).toBe('completed');
    expect(harness.getPlan()).toHaveLength(2);
    expect(pageSchema.reactiveRules?.[0].targetField).toBe('userName');
    expect(res.trace.verificationWarnings).toEqual([]);
  });

  it('eval-2: schema-patch 模式首次非法 JSON 自动触发修复并产出 diff 提案', async () => {
    const pageSchema: PageSchema = {
      methods: {},
      schemas: [
        { id: 'root', label: '页面', props: {}, type: 'page', children: [] },
      ],
    };
    let call = 0;
    const providerRegistry = new ProviderAdapterRegistry();
    providerRegistry.register({
      protocol: 'openai-chat',
      async *streamChat() {
        call += 1;
        yield call === 1
          ? { delta: 'not-valid-json', type: 'text_delta' }
          : {
              delta: JSON.stringify([
                {
                  op: 'add',
                  path: '/schemas/0/children/0',
                  value: { id: 'btn_fix', label: '修复后按钮', type: 'button' },
                },
              ]),
              type: 'text_delta',
            };
        yield { type: 'done' };
      },
      listModels: async () => [],
    });

    const harness = new AgentHarness({
      checkpoints: new CheckpointManager(),
      getComponentConfig: () => undefined,
      getOverview: () => ({
        canvasMode: 'desktop',
        cssLength: 0,
        methodNames: [],
        nodeCount: 1,
        reactiveRuleCount: 0,
        selectedNode: null,
        varNames: [],
      }),
      getPageSchema: () => pageSchema,
      getSelectedNode: () => null,
      knowledgeBase: new ComponentKnowledgeBase(() => ({})),
      permissions: new PermissionEngine(),
      providerRegistry,
      requestApproval: async () => 'allow-once',
      toolRegistry: new ToolRegistry(),
      traceCollector: new TraceCollector(),
    });

    const res = await harness.runTurn({
      input: '生成一个按钮',
      messages: [],
      mode: 'schema-patch',
      model: 'mock',
      provider: {
        apiKey: 'sk-eval',
        baseUrl: 'https://mock.local/v1',
        enabled: true,
        fetchedModels: [],
        id: 'eval',
        model: 'mock',
        name: 'Eval',
        protocol: 'openai-chat',
        useProxy: false,
      },
    });
    expect(call).toBe(2);
    expect(res.patch?.diffSummary.addedOps).toBe(1);
    expect(res.patch?.nextSchema.schemas[0].children?.[0].id).toBe('btn_fix');
  });

  it('eval-3: 写后自检拦截 this.state.<var> 与 {{ }} 模板并驱动 Agent 自修复为 this.vars 与 JSExpression', async () => {
    const pageSchema: PageSchema = {
      methods: {},
      reactiveRules: [],
      schemas: [
        { id: 'root', label: '页面', props: {}, type: 'page', children: [] },
      ],
      vars: { leaveDuration: 0 },
    };
    const bridge: DesignerHostBridge = {
      getComponentConfig: (type) =>
        type === 'text'
          ? {
              component: {} as any,
              config: { attribute: [], event: [] },
              defaultSchema: {
                label: '文本',
                props: { text: '' },
                type: 'text',
              },
              groupName: '基础元素',
            }
          : undefined,
      pageSchema,
      pushHistory: vi.fn(),
      setSelectedNode: vi.fn(),
      state: { selectedNode: pageSchema.schemas[0] },
    };

    let step = 0;
    const providerRegistry = new ProviderAdapterRegistry();
    providerRegistry.register({
      protocol: 'openai-chat',
      async *streamChat() {
        step += 1;
        switch (step) {
          case 1: {
            yield {
              toolCall: {
                arguments: JSON.stringify({
                  code: 'function calc() { this.state.leaveDuration = 33; }',
                  name: 'calc',
                }),
                id: 'm1',
                name: 'upsert_method',
              },
              type: 'tool_call',
            };
            yield {
              toolCall: {
                arguments: JSON.stringify({
                  props: { text: '{{ state.leaveDuration }} 小时' },
                  targetId: 'root',
                  type: 'text',
                }),
                id: 't1',
                name: 'add_node',
              },
              type: 'tool_call',
            };
            yield { type: 'done' };
            break;
          }
          case 2: {
            // 首次宣称完成 → 写后自检拦截 this.state.leaveDuration 与 {{ }}
            yield { delta: '已生成', type: 'text_delta' };
            yield { type: 'done' };
            break;
          }
          case 3: {
            const textId = pageSchema.schemas[0].children?.[0].id ?? '';
            yield {
              toolCall: {
                arguments: JSON.stringify({
                  code: 'function calc() { this.vars.leaveDuration = 33; }',
                  name: 'calc',
                }),
                id: 'm2',
                name: 'upsert_method',
              },
              type: 'tool_call',
            };
            yield {
              toolCall: {
                arguments: JSON.stringify({
                  id: textId,
                  updates: {
                    'props.text': {
                      type: 'JSExpression',
                      value: 'vars.leaveDuration + " 小时"',
                    },
                  },
                }),
                id: 't2',
                name: 'update_node_props',
              },
              type: 'tool_call',
            };
            yield { type: 'done' };
            break;
          }
          default: {
            yield { delta: '已修复并通过自检', type: 'text_delta' };
            yield { type: 'done' };
          }
        }
      },
      listModels: async () => [],
    });

    const toolRegistry = new ToolRegistry();
    toolRegistry.registerAll(createBuiltinTools(bridge));
    const harness = new AgentHarness({
      checkpoints: new CheckpointManager(),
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
      knowledgeBase: new ComponentKnowledgeBase(() => ({})),
      permissions: new PermissionEngine('ask-destructive'),
      providerRegistry,
      requestApproval: async () => 'allow-once',
      toolRegistry,
      traceCollector: new TraceCollector(),
    });

    const res = await harness.runTurn({
      input: '添加请假时长计算与文本',
      messages: [],
      mode: 'agent',
      model: 'mock',
      provider: {
        apiKey: 'sk-eval',
        baseUrl: 'https://mock.local/v1',
        enabled: true,
        fetchedModels: [],
        id: 'eval',
        model: 'mock',
        name: 'Eval',
        protocol: 'openai-chat',
        useProxy: false,
      },
    });
    expect(res.trace.status).toBe('completed');
    expect(pageSchema.methods?.calc.value).toContain('this.vars.leaveDuration');
    expect(pageSchema.schemas[0].children?.[0].props?.text).toEqual({
      type: 'JSExpression',
      value: 'vars.leaveDuration + " 小时"',
    });
    expect(res.trace.verificationWarnings).toEqual([]);
  });
});
