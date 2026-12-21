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

describe('builtinTools (21 tools)', () => {
  it('注册恰好 21 个工具，且 ask 模式仅暴露 read 工具', () => {
    const bridge = createTestBridge();
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    expect(registry.list()).toHaveLength(21);
    const askTools = registry.toProviderTools('ask');
    expect(
      askTools.every((t) => registry.get(t.name)?.riskLevel === 'read'),
    ).toBe(true);
    expect(askTools.some((t) => t.name === 'add_node')).toBe(false);
    expect(askTools.some((t) => t.name === 'batch_add_nodes')).toBe(false);
    expect(askTools.some((t) => t.name === 'delete_node')).toBe(false);
  });

  it('batch_add_nodes 一次性插入多节点、仅写入一次历史并返回逐项结果', async () => {
    const bridge = createTestBridge();
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    const ctx = createCtx(bridge);
    const batchAdd = registry.get('batch_add_nodes');
    if (!batchAdd) throw new Error('missing batch_add_nodes');

    const res = await batchAdd.execute(
      {
        targetId: 'root',
        items: [
          {
            field: 'name',
            label: '姓名',
            rules: [{ message: '请输入姓名', required: true }],
            type: 'input',
          },
          { type: 'unknown_widget' },
          { label: '提交', type: 'button' },
        ],
      },
      ctx,
    );

    expect(res.ok).toBe(true);
    expect(res.mutated).toBe(true);
    const data = res.data as {
      addedCount: number;
      failedCount: number;
      results: Array<{ ok: boolean }>;
    };
    expect(data.addedCount).toBe(2);
    expect(data.failedCount).toBe(1);
    expect(data.results.map((r) => r.ok)).toEqual([true, false, true]);
    expect(bridge.pageSchema.schemas[0].children).toHaveLength(2);
    expect(bridge.pageSchema.schemas[0].children?.[0].rules).toHaveLength(1);
    expect(bridge.pushHistory).toHaveBeenCalledTimes(1);
  });

  it('batch_add_nodes 在 position="bottom" 时保持 items 顺序不反转', async () => {
    const bridge = createTestBridge({
      methods: {},
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          label: '页面',
          props: {},
          type: 'page',
          children: [
            {
              id: 'anchor',
              input: true,
              label: '锚点',
              type: 'input',
            },
          ],
        },
      ],
      vars: {},
    });
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    const batchAdd = registry.get('batch_add_nodes');
    if (!batchAdd) throw new Error('missing batch_add_nodes');

    const res = await batchAdd.execute(
      {
        position: 'bottom',
        targetId: 'anchor',
        items: [
          { field: 'startTime', label: '开始时间', type: 'input' },
          { field: 'endTime', label: '结束时间', type: 'input' },
        ],
      },
      createCtx(bridge),
    );

    expect(res.ok).toBe(true);
    const labels = bridge.pageSchema.schemas[0].children?.map((c) => c.label);
    expect(labels).toEqual(['锚点', '开始时间', '结束时间']);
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
