import type { ComponentConfigModel, PageSchema } from '@aigen-designer/types';

import type { DesignerHostBridge } from './builtinTools';

import { describe, expect, it, vi } from 'vitest';

import { ComponentKnowledgeBase } from '../context/componentKnowledge';
import { createBuiltinTools } from './builtinTools';
import { ToolRegistry } from './toolRegistry';

function createTestBridge(initial?: PageSchema): DesignerHostBridge {
  const pageSchema: PageSchema = initial ?? {
    methods: {},
    reactiveRules: [],
    schemas: [
      {
        id: 'root',
        label: '页面',
        props: {},
        type: 'page',
        children: [],
      },
    ],
    vars: {
      userName: 'Alice',
    },
  };
  const configs: Record<string, ComponentConfigModel> = {
    button: {
      component: {} as any,
      config: { attribute: [], event: [] },
      defaultSchema: {
        label: '按钮',
        props: { type: 'primary' },
        type: 'button',
      },
      groupName: '基础元素',
    },
    input: {
      component: {} as any,
      config: { attribute: [], event: [] },
      defaultSchema: { input: true, label: '输入框', props: {}, type: 'input' },
      editConstraints: { parentWhitelist: ['root', 'page', 'form'] },
      groupName: '表单',
    },
    row: {
      component: {} as any,
      config: { attribute: [], event: [] },
      defaultSchema: { label: '栅格行', type: 'row', children: [] },
      editConstraints: { childWhitelist: ['col'] },
      groupName: '布局',
    },
  };
  const state = { selectedNode: pageSchema.schemas[0] };
  return {
    applyVarsSchema: vi.fn(),
    evaluateAllRules: vi.fn(),
    getComponentConfig: (type) => configs[type],
    pageSchema,
    pushHistory: vi.fn(),
    setPageMethods: vi.fn(),
    setSelectedNode(schema) {
      if (schema) state.selectedNode = schema;
    },
    state,
  };
}

function createCtx(bridge: DesignerHostBridge) {
  return {
    getOverview: () => ({
      canvasMode: 'desktop',
      cssLength: 0,
      methodNames: [],
      nodeCount: 1,
      reactiveRuleCount: 0,
      selectedNode: null,
      varNames: [],
    }),
    getPageSchema: () => bridge.pageSchema,
    getSelectedNode: () => bridge.state.selectedNode,
    knowledgeBase: new ComponentKnowledgeBase(() => ({})),
    mode: 'agent' as const,
    onUpdatePlan: vi.fn(),
    signal: new AbortController().signal,
  };
}

describe('builtinTools (20 tools)', () => {
  it('注册恰好 20 个工具，且 ask 模式仅暴露 read 工具', () => {
    const bridge = createTestBridge();
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    expect(registry.list()).toHaveLength(20);
    const askTools = registry.toProviderTools('ask');
    expect(
      askTools.every((t) => registry.get(t.name)?.riskLevel === 'read'),
    ).toBe(true);
    expect(askTools.some((t) => t.name === 'add_node')).toBe(false);
    expect(askTools.some((t) => t.name === 'delete_node')).toBe(false);
  });

  it('add_node 校验父子白名单并自动生成 id/field 与写入历史', async () => {
    const bridge = createTestBridge();
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    const ctx = createCtx(bridge);
    const addNode = registry.get('add_node');
    if (!addNode) throw new Error('missing add_node');

    const addInput = await addNode.execute(
      { label: '用户名', targetId: 'root', type: 'input' },
      ctx,
    );
    expect(addInput.ok).toBe(true);
    expect(addInput.mutated).toBe(true);
    const inserted = bridge.pageSchema.schemas[0].children?.[0];
    expect(inserted?.id).toBeTruthy();
    expect(inserted?.field).toBeTruthy();
    expect(bridge.pushHistory).toHaveBeenCalled();

    // 添加 row 后尝试把 input 放入 row（违反 childWhitelist）
    const addRow = await addNode.execute(
      { targetId: 'root', type: 'row' },
      ctx,
    );
    const rowId = (addRow.data as { id: string }).id;
    const forbidden = await addNode.execute(
      { targetId: rowId, type: 'input' },
      ctx,
    );
    expect(forbidden.ok).toBe(false);
  });

  it('delete_node 禁止删除 root，delete_var 影响摘要准确统计引用处数', async () => {
    const bridge = createTestBridge({
      methods: {},
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          label: '页面',
          type: 'page',
          children: [
            {
              id: 'btn1',
              label: '按钮',
              props: {
                title: { type: 'JSExpression', value: 'vars.userName' },
              },
              type: 'button',
            },
          ],
        },
      ],
      vars: { userName: 'Bob' },
    });
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    const ctx = createCtx(bridge);
    const delNode = registry.get('delete_node');
    const delVar = registry.get('delete_var');
    if (!delNode || !delVar?.summarizeImpact) {
      throw new Error('missing delete tools');
    }

    const delRoot = await delNode.execute({ id: 'root' }, ctx);
    expect(delRoot.ok).toBe(false);

    const impact = delVar.summarizeImpact({ name: 'userName' }, ctx);
    expect(impact.riskLevel).toBe('destructive');
    expect(impact.headline).toContain('1 处引用');
  });

  it('upsert_var 拒绝保留关键字，upsert_method 强校验 JSFunction', async () => {
    const bridge = createTestBridge();
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    const ctx = createCtx(bridge);
    const upsertVar = registry.get('upsert_var');
    const upsertMethod = registry.get('upsert_method');
    if (!upsertVar || !upsertMethod) {
      throw new Error('missing upsert tools');
    }

    const badVar = await upsertVar.execute({ name: 'class', value: 1 }, ctx);
    expect(badVar.ok).toBe(false);

    const goodMethod = await upsertMethod.execute(
      { code: 'function onSave() { return 1; }', name: 'onSave' },
      ctx,
    );
    expect(goodMethod.ok).toBe(true);
    expect(bridge.pageSchema.methods?.onSave).toEqual({
      type: 'JSFunction',
      value: 'function onSave() { return 1; }',
    });

    const badMethod = await upsertMethod.execute(
      { code: 'function broken( {', name: 'broken' },
      ctx,
    );
    expect(badMethod.ok).toBe(false);
  });
});
