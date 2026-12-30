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
    form: {
      component: {} as any,
      config: { attribute: [], event: [] },
      defaultSchema: { label: '表单', props: {}, type: 'form', children: [] },
      groupName: '表单',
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

function getTool(registry: ToolRegistry, name: string) {
  const tool = registry.get(name);
  if (!tool) throw new Error(`missing tool: ${name}`);
  return tool;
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

describe('builtinTools (30 tools)', () => {
  it('注册恰好 30 个工具，且 ask 模式仅暴露 read 工具', () => {
    const bridge = createTestBridge();
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    expect(registry.list()).toHaveLength(30);
    const askTools = registry.toProviderTools('ask');
    expect(
      askTools.every((t) => registry.get(t.name)?.riskLevel === 'read'),
    ).toBe(true);
    expect(askTools.some((t) => t.name === 'add_node')).toBe(false);
    expect(askTools.some((t) => t.name === 'batch_add_nodes')).toBe(false);
    expect(askTools.some((t) => t.name === 'batch_update_node_props')).toBe(
      false,
    );
    expect(askTools.some((t) => t.name === 'batch_upsert_vars')).toBe(false);
    expect(askTools.some((t) => t.name === 'batch_upsert_methods')).toBe(false);
    expect(askTools.some((t) => t.name === 'batch_upsert_reactive_rules')).toBe(
      false,
    );
    expect(askTools.some((t) => t.name === 'delete_node')).toBe(false);
    expect(askTools.some((t) => t.name === 'reset_canvas_content')).toBe(false);
    expect(askTools.some((t) => t.name === 'get_reactive_rules')).toBe(true);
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

    // LLM 字符串化字面量（"null" / "0" / "true" / "{}"）应自动还原为真实 JSON 类型
    await upsertVar.execute({ name: 'res', value: 'null' }, ctx);
    await upsertVar.execute({ name: 'hours', value: '0' }, ctx);
    await upsertVar.execute({ name: 'flag', value: 'true' }, ctx);
    await upsertVar.execute({ name: 'obj', value: '{"a":1}' }, ctx);
    expect(bridge.pageSchema.vars?.res).toBeNull();
    expect(bridge.pageSchema.vars?.hours).toBe(0);
    expect(bridge.pageSchema.vars?.flag).toBe(true);
    expect(bridge.pageSchema.vars?.obj).toEqual({ a: 1 });
  });

  it('batch_add_nodes 扁平项支持保留自定义 id 与 nested children', async () => {
    const bridge = createTestBridge();
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    const batchAdd = registry.get('batch_add_nodes');
    if (!batchAdd) throw new Error('missing batch_add_nodes');

    const res = await batchAdd.execute(
      {
        targetId: 'root',
        items: [
          {
            id: 'custom_form',
            props: { name: 'leaveForm' },
            type: 'form',
            children: [
              {
                field: 'name',
                id: 'f_name',
                input: true,
                label: '姓名',
                type: 'input',
              },
            ],
          },
        ],
      },
      createCtx(bridge),
    );
    expect(res.ok).toBe(true);
    const inserted = bridge.pageSchema.schemas[0].children?.[0];
    expect(inserted?.id).toBe('custom_form');
    expect(inserted?.children?.[0].id).toBe('f_name');

    // 拒绝 children 中误包裹 node 对象（缺少 type）
    const badNested = await batchAdd.execute(
      {
        targetId: 'root',
        items: [
          {
            node: {
              id: 'bad_wrap',
              type: 'form',
              children: [{ node: { label: '坏子节点', type: 'input' } } as any],
            },
          },
        ],
      },
      createCtx(bridge),
    );
    expect(badNested.ok).toBe(false);
    expect(
      (badNested.data as undefined | { results?: Array<{ error?: string }> })
        ?.results?.[0]?.error,
    ).toContain('children[0]');
  });

  it('upsert_reactive_rule 拒绝数组 effects、visible 键及扁平 condition', async () => {
    const bridge = createTestBridge();
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    const upsertRule = registry.get('upsert_reactive_rule');
    if (!upsertRule) throw new Error('missing upsert_reactive_rule');

    const badArray = await upsertRule.execute(
      {
        rule: {
          condition: { field: 'type', operator: '==', value: '企业' },
          effects: [{ type: 'visible', value: true }],
          targetField: 'taxNo',
        },
      },
      createCtx(bridge),
    );
    expect(badArray.ok).toBe(false);
    expect(badArray.error).toContain('普通对象');

    const badKey = await upsertRule.execute(
      {
        rule: {
          condition: {
            logic: 'AND',
            items: [{ field: 'type', operator: '==', value: '企业' }],
          },
          effects: { visible: true },
          targetField: 'taxNo',
        },
      },
      createCtx(bridge),
    );
    expect(badKey.ok).toBe(false);
    expect(badKey.error).toContain('hidden');

    const badCond = await upsertRule.execute(
      {
        rule: {
          condition: { field: 'type', operator: '==', value: '企业' },
          effects: { hidden: false, required: true },
          targetField: 'taxNo',
        },
      },
      createCtx(bridge),
    );
    expect(badCond.ok).toBe(false);
    expect(badCond.error).toContain('items');

    const good = await upsertRule.execute(
      {
        rule: {
          condition: {
            logic: 'AND',
            items: [{ field: 'type', operator: '==', value: '企业' }],
          },
          effects: { hidden: false, required: true },
          elseEffects: { hidden: true, required: false },
          targetField: 'taxNo',
        },
      },
      createCtx(bridge),
    );
    expect(good.ok).toBe(true);
  });

  it('delete_reactive_rule 删除指定规则并触发重算，缺失 id 返回错误', async () => {
    const bridge = createTestBridge();
    bridge.pageSchema.reactiveRules = [
      {
        condition: {
          logic: 'AND',
          items: [{ field: 'type', operator: '==', value: '企业' }],
        },
        effects: { hidden: false },
        enabled: true,
        id: 'rule_to_delete',
        targetField: 'taxNo',
      },
    ];
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    const delRule = registry.get('delete_reactive_rule');
    if (!delRule?.summarizeImpact) {
      throw new Error('missing delete_reactive_rule');
    }

    const impact = delRule.summarizeImpact(
      { id: 'rule_to_delete' },
      createCtx(bridge),
    );
    expect(impact.riskLevel).toBe('destructive');
    expect(impact.details.join(' ')).toContain('taxNo');

    const missing = await delRule.execute(
      { id: 'non_existent' },
      createCtx(bridge),
    );
    expect(missing.ok).toBe(false);
    expect(missing.error).toContain('rule_to_delete');

    const ok = await delRule.execute(
      { id: 'rule_to_delete' },
      createCtx(bridge),
    );
    expect(ok.ok).toBe(true);
    expect(bridge.pageSchema.reactiveRules).toHaveLength(0);
    expect(bridge.evaluateAllRules).toHaveBeenCalled();
  });

  it('get_reactive_rules / batch_delete_nodes / reset_canvas_content 完整覆盖整页重构场景', async () => {
    const bridge = createTestBridge({
      methods: {
        onSubmit: { type: 'JSFunction', value: 'function onSubmit() {}' },
      },
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'dept', operator: '==', value: '研发部' }],
          },
          effects: { computedValue: '北京' },
          enabled: true,
          id: 'rule_city',
          targetField: 'city',
        },
      ],
      schemas: [
        {
          id: 'root',
          label: '页面',
          type: 'page',
          children: [
            { id: 'n1', label: '节点1', type: 'input' },
            { id: 'n2', label: '节点2', type: 'button' },
            { id: 'n3', label: '节点3', type: 'button' },
          ],
        },
      ],
      vars: { draft: null },
    });
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    const ctx = createCtx(bridge);

    const getRules = getTool(registry, 'get_reactive_rules');
    const rulesRes = await getRules.execute({}, ctx);
    expect(rulesRes.ok).toBe(true);
    expect(
      (rulesRes.data as { rules: Array<{ id: string }> }).rules[0].id,
    ).toBe('rule_city');

    const batchDel = getTool(registry, 'batch_delete_nodes');
    const delRes = await batchDel.execute({ ids: ['root', 'n1', 'n2'] }, ctx);
    expect(delRes.ok).toBe(true);
    expect(bridge.pageSchema.schemas[0].children?.map((c) => c.id)).toEqual([
      'n3',
    ]);

    const resetTool = getTool(registry, 'reset_canvas_content');
    const resetRes = await resetTool.execute({}, ctx);
    expect(resetRes.ok).toBe(true);
    expect(bridge.pageSchema.schemas[0].children).toEqual([]);
    expect(bridge.pageSchema.vars).toEqual({});
    expect(bridge.pageSchema.methods).toEqual({});
    expect(bridge.pageSchema.reactiveRules).toEqual([]);
    expect(bridge.evaluateAllRules).toHaveBeenCalled();
  });

  it('ask_user 支持单选/手动输入、缺失 options 自动降级为 text、无头环境优雅回退', async () => {
    const bridge = createTestBridge();
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    const askUser = registry.get('ask_user');
    if (!askUser) throw new Error('missing ask_user');

    // 无头环境（无 requestUserInput）
    const headlessRes = await askUser.execute(
      { questions: [{ id: 'q1', prompt: '删除还是隐藏？' }] },
      createCtx(bridge),
    );
    expect(headlessRes.ok).toBe(false);

    // 交互环境：无 options 自动降级为 text，返回结构化答案
    let capturedMode: string | undefined;
    const interactiveCtx = {
      ...createCtx(bridge),
      requestUserInput: async (req: {
        questions: Array<{ selectionMode?: string }>;
      }) => {
        capturedMode = req.questions[0]?.selectionMode;
        return {
          action: 'submit' as const,
          answers: { q1: '直接删除并替换为只读输入框' },
          customText: '标签宽度保持 100px',
        };
      },
    };
    const res = await askUser.execute(
      {
        questions: [{ id: 'q1', prompt: '请确认替换方式' }],
        summary: '需要将 text 节点替换为表单控件',
      },
      interactiveCtx,
    );
    expect(capturedMode).toBe('text');
    expect(res.ok).toBe(true);
    expect((res.data as { action?: string }).action).toBe('submit');
  });

  it('batch_add_nodes 拒绝同一项混用 node 与顶层 children/props 并给出扁平示例', async () => {
    const bridge = createTestBridge();
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    const batchAdd = getTool(registry, 'batch_add_nodes');

    const res = await batchAdd.execute(
      {
        targetId: 'root',
        items: [
          {
            node: { id: 'f_conflict', type: 'form' },
            props: { layout: 'inline' },
            children: [{ field: 'name', label: '姓名', type: 'input' }],
          },
        ],
      },
      createCtx(bridge),
    );

    expect(res.ok).toBe(false);
    expect(res.mutated).toBe(false);
    const firstErr = (
      res.data as { results: Array<{ error?: string; ok: boolean }> }
    ).results[0];
    expect(firstErr.ok).toBe(false);
    expect(firstErr.error).toContain('children');
    expect(firstErr.error).toContain('props');
    expect(firstErr.error).toContain('"type": "form"');
    expect(bridge.pageSchema.schemas[0].children).toHaveLength(0);
    expect(bridge.pushHistory).not.toHaveBeenCalled();
  });

  it('batch_upsert_vars / batch_upsert_methods / batch_upsert_reactive_rules 批量写入、单次同步且逐项报出错误', async () => {
    const bridge = createTestBridge();
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    const ctx = createCtx(bridge);

    const batchVars = getTool(registry, 'batch_upsert_vars');
    const varsRes = await batchVars.execute(
      {
        items: [
          { name: 'page', value: '1' },
          { name: 'class', value: 'reserved' },
          { name: 'customers', value: '[]' },
        ],
      },
      ctx,
    );
    expect(varsRes.ok).toBe(true);
    expect(varsRes.mutated).toBe(true);
    expect(varsRes.data).toMatchObject({
      failedCount: 1,
      totalVars: 3,
      updatedCount: 2,
    });
    expect(bridge.pageSchema.vars?.page).toBe(1);
    expect(bridge.pageSchema.vars?.customers).toEqual([]);
    expect(bridge.pageSchema.vars?.class).toBeUndefined();
    expect(bridge.applyVarsSchema).toHaveBeenCalledTimes(1);
    expect(bridge.pushHistory).toHaveBeenCalledTimes(1);

    const upsertVar = getTool(registry, 'upsert_var');
    const singleVarRes = await upsertVar.execute(
      { name: 'pageSize', value: 10 },
      ctx,
    );
    expect(singleVarRes.data).toMatchObject({ name: 'pageSize', totalVars: 4 });

    const batchMethods = getTool(registry, 'batch_upsert_methods');
    const methodsRes = await batchMethods.execute(
      {
        items: [
          {
            code: 'function refreshTable() { return this.vars.page; }',
            name: 'refreshTable',
          },
          {
            code: 'function broken( {',
            name: 'broken',
          },
          {
            code: 'function handleQuery() { return this.refreshTable(); }',
            name: 'handleQuery',
          },
        ],
      },
      ctx,
    );
    expect(methodsRes.ok).toBe(true);
    expect(methodsRes.mutated).toBe(true);
    expect(methodsRes.data).toMatchObject({
      failedCount: 1,
      totalMethods: 2,
      updatedCount: 2,
    });
    expect(bridge.pageSchema.methods?.refreshTable?.type).toBe('JSFunction');
    expect(bridge.pageSchema.methods?.handleQuery?.type).toBe('JSFunction');
    expect(bridge.pageSchema.methods?.broken).toBeUndefined();
    expect(bridge.setPageMethods).toHaveBeenCalledTimes(1);
    expect(bridge.pushHistory).toHaveBeenCalledTimes(3);

    const upsertMethod = getTool(registry, 'upsert_method');
    const singleMethodRes = await upsertMethod.execute(
      {
        code: 'function handleReset() { this.vars.page = 1; }',
        name: 'handleReset',
      },
      ctx,
    );
    expect(singleMethodRes.data).toMatchObject({
      name: 'handleReset',
      totalMethods: 3,
    });

    const batchRules = getTool(registry, 'batch_upsert_reactive_rules');
    const rulesRes = await batchRules.execute(
      {
        rules: [
          {
            condition: {
              logic: 'AND',
              items: [{ field: 'status', operator: '==', value: 'disabled' }],
            },
            effects: { disabled: true },
            id: 'r_ok',
            targetField: 'remark',
          },
          {
            condition: { field: 'status', operator: '==', value: 'disabled' },
            effects: { visible: false },
            targetField: 'reason',
          },
        ],
      },
      ctx,
    );
    expect(rulesRes.ok).toBe(true);
    expect(rulesRes.mutated).toBe(true);
    expect(rulesRes.data).toMatchObject({ failedCount: 1, updatedCount: 1 });
    expect(bridge.pageSchema.reactiveRules).toHaveLength(1);
    expect(bridge.pageSchema.reactiveRules?.[0].id).toBe('r_ok');
    expect(bridge.evaluateAllRules).toHaveBeenCalledTimes(1);
    expect(bridge.pushHistory).toHaveBeenCalledTimes(5);

    // 全部失败时 ok 为 false 且不写入历史
    const allFailVars = await batchVars.execute(
      { items: [{ name: 'for', value: 1 }] },
      ctx,
    );
    expect(allFailVars.ok).toBe(false);
    expect(allFailVars.mutated).toBe(false);
    expect(bridge.pushHistory).toHaveBeenCalledTimes(5);
  });

  it('round 8：upsert_var 与 batch_upsert_vars 硬拒绝非标准 spell 字段与缺少 vars. 前缀的裸变量引用', async () => {
    const bridge = createTestBridge();
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    const ctx = createCtx(bridge);

    const upsertVar = getTool(registry, 'upsert_var');
    const spellRes = await upsertVar.execute(
      {
        name: 'filteredData',
        value: {
          spell: 'return allData.filter(...)',
          type: 'JSExpression',
          value: 'allData',
        },
      },
      ctx,
    );
    expect(spellRes.ok).toBe(false);
    expect(spellRes.error).toContain('spell');

    const batchVars = getTool(registry, 'batch_upsert_vars');
    const batchRes = await batchVars.execute(
      {
        items: [
          { name: 'allData', value: [{ id: 'RK1' }] },
          {
            name: 'filteredData',
            value: { type: 'JSExpression', value: 'allData' },
          },
          {
            name: 'total',
            value: { type: 'JSExpression', value: 'vars.filteredData.length' },
          },
        ],
      },
      ctx,
    );
    expect(batchRes.ok).toBe(true);
    expect(batchRes.data).toMatchObject({ failedCount: 1, updatedCount: 2 });
    const badResult = (
      batchRes.data as {
        results: Array<{ error?: string; name: string; ok: boolean }>;
      }
    ).results.find((r) => r.name === 'filteredData');
    expect(badResult?.ok).toBe(false);
    expect(badResult?.error).toContain('vars.');
    expect(bridge.pageSchema.vars?.filteredData).toBeUndefined();
    expect(bridge.pageSchema.vars?.total).toEqual({
      type: 'JSExpression',
      value: 'vars.filteredData.length',
    });
  });

  it('batch_update_node_props 一次性更新多节点属性、拦截危险键并支持 deferHistoryPush', async () => {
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
            { id: 'ipt_a', input: true, label: 'A', props: {}, type: 'input' },
            { id: 'ipt_b', input: true, label: 'B', props: {}, type: 'input' },
          ],
        },
      ],
      vars: {},
    });
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    const batchUpdate = getTool(registry, 'batch_update_node_props');

    const deferred: string[] = [];
    const res = await batchUpdate.execute(
      {
        items: [
          {
            id: 'ipt_a',
            updates: { label: '客户名称', 'props.allowClear': true },
          },
          { id: 'ipt_b', updates: { '__proto__.polluted': 1 } },
          { id: 'ipt_b', updates: { 'props.placeholder': '请输入' } },
          { id: 'missing_id', updates: { label: 'X' } },
        ],
      },
      { ...createCtx(bridge), deferHistoryPush: (l) => deferred.push(l) },
    );

    expect(res.ok).toBe(true);
    expect(res.mutated).toBe(true);
    expect(res.data).toMatchObject({ failedCount: 2, updatedCount: 2 });
    expect(bridge.pageSchema.schemas[0].children?.[0].label).toBe('客户名称');
    expect(bridge.pageSchema.schemas[0].children?.[1].props?.placeholder).toBe(
      '请输入',
    );
    expect(bridge.pushHistory).not.toHaveBeenCalled();
    expect(deferred).toHaveLength(1);
  });

  it('batch_add_nodes 在返回结果中附带轻量即时结构 warnings（如表格缺失自定义插槽）', async () => {
    const bridge = createTestBridge();
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    const batchAdd = getTool(registry, 'batch_add_nodes');

    const res = await batchAdd.execute(
      {
        targetId: 'root',
        items: [
          {
            node: {
              id: 'tbl_1',
              props: {
                columns: [
                  {
                    customSlot: true,
                    dataIndex: 'amount',
                    fixed: 'left',
                    key: 'amount',
                    slotName: 'cell_amount',
                    title: '金额',
                  },
                ],
              },
              type: 'table',
            },
          },
        ],
      },
      createCtx(bridge),
    );

    expect(res.ok).toBe(true);
    const data = res.data as { warnings?: string[] };
    expect(data.warnings?.some((w) => w.includes('cell_amount'))).toBe(true);
    const insertedTable = bridge.pageSchema.schemas[0].children?.[0];
    expect(insertedTable?.props?.scroll?.x).toBe('max-content');
    expect(insertedTable?.props?.columns?.[0]?.width).toBe(140);
  });

  it('add_node 扁平分支保留 id/rules/slots/children/on 且 add_node 与 batch_add_nodes 均支持 JSExpression label (P1-07)', async () => {
    const bridge = createTestBridge();
    const registry = new ToolRegistry();
    registry.registerAll(createBuiltinTools(bridge));
    const addNode = getTool(registry, 'add_node');
    const batchAdd = getTool(registry, 'batch_add_nodes');

    const exprLabel = {
      type: 'JSExpression',
      value: "vars.mode === 'edit' ? '编辑' : '新增'",
    };

    const addArgs = {
      id: 'create_btn',
      label: exprLabel,
      on: { click: [{ methodName: 'handleCreate', type: 'custom' }] },
      props: { type: 'primary' },
      rules: [{ message: '必填', required: true }],
      slots: { icon: [{ id: 'slot_icon', type: 'icon' }] },
      targetId: 'root',
      type: 'button',
      children: [{ id: 'inner_txt', props: { text: '子文本' }, type: 'span' }],
    };
    expect(registry.validateArgs(addNode, addArgs)).toBeNull();
    const addRes = await addNode.execute(addArgs, createCtx(bridge));
    expect(addRes.ok).toBe(true);
    const created = bridge.pageSchema.schemas[0].children?.find(
      (n) => n.id === 'create_btn',
    );
    expect(created).toBeDefined();
    expect(created?.label).toEqual(exprLabel);
    expect(created?.on?.click).toEqual([
      { methodName: 'handleCreate', type: 'custom' },
    ]);
    expect(created?.rules).toEqual([{ message: '必填', required: true }]);
    expect(created?.slots?.icon?.[0]?.id).toBe('slot_icon');
    expect(created?.children?.[0]?.id).toBe('inner_txt');

    const invalidAdd = await addNode.execute(
      { label: { bad: 1 }, targetId: 'root', type: 'button' },
      createCtx(bridge),
    );
    expect(invalidAdd.ok).toBe(false);

    const batchArgs = {
      targetId: 'root',
      items: [
        {
          id: 'btn_expr',
          label: exprLabel,
          type: 'button',
        },
        {
          id: 'btn_formula',
          label: {
            __isExpression__: true,
            content: 'IF($vars.ok, "通过", "待审")',
          },
          type: 'button',
        },
        {
          id: 'btn_invalid',
          label: { bad: true },
          type: 'button',
        },
      ],
    };
    expect(registry.validateArgs(batchAdd, batchArgs)).toBeNull();
    const batchRes = await batchAdd.execute(batchArgs, createCtx(bridge));
    expect(batchRes.ok).toBe(true);
    const results = (
      batchRes.data as { results: Array<{ id?: string; ok: boolean }> }
    ).results;
    expect(results[0].ok).toBe(true);
    expect(results[1].ok).toBe(true);
    expect(results[2].ok).toBe(false);
    expect(
      bridge.pageSchema.schemas[0].children?.find((n) => n.id === 'btn_expr')
        ?.label,
    ).toEqual(exprLabel);
    expect(
      bridge.pageSchema.schemas[0].children?.find((n) => n.id === 'btn_formula')
        ?.label,
    ).toEqual({
      __isExpression__: true,
      content: 'IF($vars.ok, "通过", "待审")',
    });

    // batch_add_nodes rejects mixing node with top-level id / slots
    const conflictBatch = await batchAdd.execute(
      {
        targetId: 'root',
        items: [
          {
            id: 'dup_id',
            node: { id: 'inner_id', type: 'button' },
          },
          {
            node: { id: 'inner_id_2', type: 'button' },
            slots: { icon: [] },
          },
        ],
      },
      createCtx(bridge),
    );
    expect(conflictBatch.ok).toBe(false);
    const conflictResults = (
      conflictBatch.data as { results: Array<{ error?: string; ok: boolean }> }
    ).results;
    expect(conflictResults[0].error).toContain('id');
    expect(conflictResults[1].error).toContain('slots');

    // flat add_node ignores array props/on/slots instead of spreading them as objects
    const arrIgnored = await addNode.execute(
      {
        id: 'arr_guard_btn',
        on: [] as unknown as Record<string, unknown>,
        props: ['bad'] as unknown as Record<string, unknown>,
        slots: [] as unknown as Record<string, unknown>,
        targetId: 'root',
        type: 'button',
      },
      createCtx(bridge),
    );
    expect(arrIgnored.ok).toBe(true);
    const arrGuardNode = bridge.pageSchema.schemas[0].children?.find(
      (n) => n.id === 'arr_guard_btn',
    );
    expect(Array.isArray(arrGuardNode?.props)).toBe(false);
    expect(arrGuardNode?.props).not.toHaveProperty('0');
    expect(arrGuardNode?.on).toBeUndefined();
    expect(arrGuardNode?.slots).toBeUndefined();
  });
});
