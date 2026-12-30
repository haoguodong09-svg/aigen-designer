import type { DesignerProps, PageSchema } from '@aigen-designer/types';

import { effectScope, nextTick } from 'vue';

// 先初始化 manager 单例，避免通过 hooks barrel 触发循环依赖
import '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
import { afterEach, describe, expect, it, vi } from 'vitest';
// eslint-disable-next-line perfectionist/sort-imports
import { useDesigner } from './useDesigner';

let activeScope: null | ReturnType<typeof effectScope> = null;

function createDesignerInstance(props: Partial<DesignerProps> = {}) {
  const emit = vi.fn();
  activeScope?.stop();
  activeScope = effectScope();
  const instance = activeScope.run(() =>
    useDesigner(props as DesignerProps, emit),
  );
  if (!instance) {
    throw new Error('Failed to create useDesigner instance');
  }
  return { emit, ...instance };
}

afterEach(() => {
  activeScope?.stop();
  activeScope = null;
});

describe('useDesigner reset() 全量清空与撤销恢复', () => {
  it('清空画布时应同步清除 schemas、vars（含访问器）、methods、reactiveRules、css 与运行态', async () => {
    const { emit, pageManager, pageSchema, reset, revoke, state } =
      createDesignerInstance();

    // 模拟初始化后页面写入了组件、变量（普通 + 表达式 + getter/setter）、方法、联动规则与全局 CSS
    pageSchema.schemas = [
      {
        id: 'root',
        label: '页面',
        props: {},
        type: 'page',
        children: [
          {
            field: 'title',
            id: 'input_1',
            label: '标题',
            props: {},
            type: 'input',
          },
        ],
      },
    ];
    pageSchema.vars = {
      count: 3,
      doubled: {
        accessor: {
          getter: {
            type: 'JSFunction',
            value: 'function getter() { return (vars.count ?? 0) * 2; }',
          },
        },
        defaultValue: 0,
        type: 'StateAccessor',
      },
      label: {
        type: 'JSExpression',
        value: '"数量:" + vars.count',
      },
    };
    pageSchema.methods = {
      onSubmit: {
        type: 'JSFunction',
        value: 'function onSubmit() { return this.vars.count; }',
      },
    };
    pageSchema.reactiveRules = [
      {
        condition: { type: 'JSExpression', value: 'vars.count > 0' },
        effects: { hidden: true },
        enabled: true,
        id: 'rule_1',
        targetField: 'title',
      },
    ];
    pageSchema.css = '.custom-page { color: red; }';
    pageSchema.canvas = { mode: 'tablet', width: '780px' };

    pageManager.setPageMethods(pageSchema.methods, false);
    pageManager.applyVarsSchema(pageSchema.vars);
    pageManager.reactiveEngine.evaluateAllRules();
    state.hoverNode = pageSchema.schemas[0].children?.[0] ?? null;
    revoke.push('编辑页面', true);

    expect(pageManager.vars.value.count).toBe(3);
    expect(pageManager.vars.value.doubled).toBe(6);
    expect(typeof pageManager.funcs.value.onSubmit).toBe('function');

    // 执行清空
    reset();

    // 1. PageSchema 各顶层字段均已清空，canvas 视口模式保留
    expect(pageSchema.schemas).toEqual([
      {
        id: 'root',
        label: '页面',
        props: {},
        type: 'page',
        children: [],
      },
    ]);
    expect(pageSchema.vars).toEqual({});
    expect(pageSchema.methods).toEqual({});
    expect(pageSchema.reactiveRules).toEqual([]);
    expect(pageSchema.css).toBe('');
    expect(pageSchema.canvas?.mode).toBe('tablet');

    // 2. 运行态方法表、变量值与悬停状态同步清空
    expect(pageManager.vars.value).toEqual({});
    expect(pageManager.funcs.value).toEqual({});
    expect(state.selectedNode?.id).toBe('root');
    expect(state.hoverNode).toBeNull();
    expect(emit).toHaveBeenCalledWith('reset', pageSchema);

    // 3. 修改变量不会再触发已卸载的 getter 访问器
    pageManager.setVar('count', 10);
    await nextTick();
    expect(pageManager.vars.value.count).toBe(10);
    expect(pageManager.vars.value.doubled).toBeUndefined();

    // 4. 撤销应立即恢复被清空的组件、变量、方法、规则与样式
    expect(revoke.undo()).toBe(true);
    await nextTick();

    expect(pageSchema.schemas[0].children).toHaveLength(1);
    expect(pageSchema.schemas[0].children?.[0]?.id).toBe('input_1');
    expect(Object.keys(pageSchema.vars ?? {})).toEqual([
      'count',
      'doubled',
      'label',
    ]);
    expect(Object.keys(pageSchema.methods ?? {})).toEqual(['onSubmit']);
    expect(pageSchema.reactiveRules).toHaveLength(1);
    expect(pageSchema.css).toBe('.custom-page { color: red; }');
    expect(pageManager.vars.value.count).toBe(3);
    expect(pageManager.vars.value.doubled).toBe(6);
    expect(typeof pageManager.funcs.value.onSubmit).toBe('function');
  });

  it('画布节点未变但存在 vars / reactiveRules / css 时，reset 不会被早退拦截', () => {
    const { emit, pageManager, pageSchema, reset } = createDesignerInstance();

    // 仅添加状态变量（schemas 和 methods 仍与默认值一致）
    pageSchema.vars = { token: 'abc' };
    pageManager.applyVarsSchema(pageSchema.vars);
    reset();
    expect(pageSchema.vars).toEqual({});
    expect(pageManager.vars.value).toEqual({});
    expect(emit).toHaveBeenCalledTimes(1);

    // 仅添加全局 CSS
    pageSchema.css = '.only-css { padding: 8px; }';
    reset();
    expect(pageSchema.css).toBe('');
    expect(emit).toHaveBeenCalledTimes(2);

    // 仅添加联动规则
    pageSchema.reactiveRules = [
      {
        condition: { type: 'JSExpression', value: 'true' },
        effects: { disabled: true },
        enabled: true,
        id: 'rule_only',
        targetField: 'f1',
      },
    ];
    reset();
    expect(pageSchema.reactiveRules).toEqual([]);
    expect(emit).toHaveBeenCalledTimes(3);

    // 全部已恢复默认后再次 reset 应早退不重复触发
    reset();
    expect(emit).toHaveBeenCalledTimes(3);
  });

  it('多次编辑与 reset 不会污染内部默认 schema 引用', () => {
    const { pageSchema, reset } = createDesignerInstance();

    pageSchema.schemas[0].children?.push({
      id: 'btn_1',
      label: '按钮1',
      props: {},
      type: 'button',
    });
    reset();
    expect(pageSchema.schemas[0].children).toEqual([]);

    // 再次编辑后仍可正常清空
    pageSchema.schemas[0].children?.push({
      id: 'btn_2',
      label: '按钮2',
      props: {},
      type: 'button',
    });
    reset();
    expect(pageSchema.schemas[0].children).toEqual([]);
  });

  it('传入自定义 props.defaultSchema 时，init 与 reset 均按自定义默认态还原', () => {
    const defaultSchema: PageSchema = {
      css: '.default { margin: 0; }',
      methods: {
        initPage: {
          type: 'JSFunction',
          value: 'function initPage() { return 1; }',
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          label: '默认页',
          props: {},
          type: 'page',
          children: [],
        },
      ],
      vars: { theme: 'light' },
    };

    const { pageManager, pageSchema, reset } = createDesignerInstance({
      defaultSchema,
    });

    expect(pageSchema.vars).toEqual({ theme: 'light' });
    expect(pageSchema.css).toBe('.default { margin: 0; }');
    expect(pageManager.vars.value.theme).toBe('light');
    expect(typeof pageManager.funcs.value.initPage).toBe('function');

    // 修改所有字段后重置
    pageSchema.vars = { extra: 123, theme: 'dark' };
    pageSchema.methods = {
      extraFn: {
        type: 'JSFunction',
        value: 'function extraFn() {}',
      },
    };
    pageSchema.css = '.modified {}';
    reset();

    expect(pageSchema.vars).toEqual({ theme: 'light' });
    expect(Object.keys(pageSchema.methods ?? {})).toEqual(['initPage']);
    expect(pageSchema.css).toBe('.default { margin: 0; }');
    expect(pageManager.vars.value).toEqual({ theme: 'light' });
    expect(Object.keys(pageManager.funcs.value)).toEqual(['initPage']);
  });

  it('Schema 未变但仅运行态脏（表单/setVar/setAttr/待决操作）时 reset 仍需清理运行态并 emit reset', () => {
    const { emit, pageManager, pageSchema, reset, revoke, state } =
      createDesignerInstance();

    expect(pageManager.hasDirtyRuntimeState()).toBe(false);
    const undoCountBefore = revoke.getUndoCount();

    // Schema 保持默认，仅写入运行态脏数据
    pageManager.setFormData({ name: '交互演练' }, 'default');
    pageManager.setVar('count', 7);
    pageManager.reactiveStateMap['default:name'] = { hidden: true };
    pageManager.enqueuePendingOperation('ghost', {
      args: [],
      methodName: 'setValue',
      timestamp: Date.now(),
    });
    state.hoverNode = { id: 'ghost_hover', props: {}, type: 'input' };
    state.selectedNode = { id: 'ghost_selected', props: {}, type: 'input' };
    expect(pageManager.hasDirtyRuntimeState()).toBe(true);

    reset();

    expect(pageManager.forms.value).toEqual({});
    expect(pageManager.pageFormData).toEqual({});
    expect(pageManager.vars.value).toEqual({});
    expect(pageManager.reactiveStateMap).toEqual({});
    expect(pageManager.pendingOperations.value).toEqual({});
    expect(pageManager.hasDirtyRuntimeState()).toBe(false);
    expect(state.selectedNode?.id).toBe('root');
    expect(state.hoverNode).toBeNull();
    expect(emit).toHaveBeenCalledWith('reset', pageSchema);
    // 仅运行态脏时 Schema 未变化：不写入无差异的空历史记录
    expect(revoke.getUndoCount()).toBe(undoCountBefore);

    // 再次调用：Schema 与运行态都干净，早退不重复 emit
    emit.mockClear();
    reset();
    expect(emit).not.toHaveBeenCalled();
  });

  it('初始化后立即编辑并 reset，撤销/重做完整恢复', () => {
    const { pageSchema, reset, revoke } = createDesignerInstance();

    expect(revoke.currentRecord.value?.type).toBe('初始化');

    pageSchema.schemas[0].children?.push({
      id: 'btn_1',
      label: '按钮1',
      props: {},
      type: 'button',
    });
    // 普通编辑仍在 200ms 防抖窗口内（尚未落链）
    revoke.push('添加组件');
    expect(revoke.currentRecord.value?.type).toBe('初始化');

    reset();

    expect(pageSchema.schemas[0].children).toEqual([]);
    expect(revoke.currentRecord.value?.type).toBe('重置操作');
    expect(revoke.recordList.value.map((record) => record.type)).toEqual([
      '初始化',
      '添加组件',
    ]);

    expect(revoke.undo()).toBe(true);
    expect(pageSchema.schemas[0].children?.[0]?.id).toBe('btn_1');
    expect(revoke.redo()).toBe(true);
    expect(pageSchema.schemas[0].children).toEqual([]);
  });

  it('初始化后 200ms 防抖窗口内编辑再 reset，撤销回到编辑后状态而非更早状态', () => {
    const { pageSchema, reset, revoke } = createDesignerInstance();

    // 先完成一次已落链的编辑
    pageSchema.schemas[0].children?.push({
      id: 'first_1',
      label: '第一个',
      props: {},
      type: 'button',
    });
    revoke.push('第一次编辑', true);

    // 紧接着在防抖窗口内做第二次编辑（不等待 200ms）
    pageSchema.schemas[0].children?.push({
      id: 'second_1',
      label: '第二个',
      props: {},
      type: 'button',
    });
    revoke.push('第二次编辑');

    reset();

    // 清空前先 flush：撤销应恢复到包含两个按钮的编辑后状态
    expect(revoke.undo()).toBe(true);
    expect(
      pageSchema.schemas[0].children?.map((item: { id?: string }) => item.id),
    ).toEqual(['first_1', 'second_1']);

    // 继续撤销可回到第一次编辑后的状态
    expect(revoke.undo()).toBe(true);
    expect(
      pageSchema.schemas[0].children?.map((item: { id?: string }) => item.id),
    ).toEqual(['first_1']);
    expect(revoke.redo()).toBe(true);
    expect(
      pageSchema.schemas[0].children?.map((item: { id?: string }) => item.id),
    ).toEqual(['first_1', 'second_1']);
  });

  it('带旧版 FieldLink 的 defaultSchema 规范化后，init/reset 早退正常且不重复升轨', () => {
    const defaultSchema: PageSchema = {
      css: '',
      methods: {},
      schemas: [
        {
          id: 'root',
          label: '页面',
          props: {},
          type: 'page',
          children: [
            {
              id: 'vip_select',
              links: [
                {
                  behavior: 'HIDE',
                  id: 'link_1',
                  sourceField: 'vip',
                  targetId: 'discount_input',
                  when: {
                    logic: 'AND',
                    items: [{ field: 'vip', operator: '==', value: 'no' }],
                  },
                },
              ],
              props: {},
              type: 'select',
            },
            {
              id: 'discount_input',
              props: {},
              type: 'input',
            },
          ],
        },
      ],
      vars: {},
    };

    const { emit, pageSchema, reset, revoke } = createDesignerInstance({
      defaultSchema,
    });

    expect(pageSchema.reactiveRules).toHaveLength(1);
    expect(pageSchema.reactiveRules?.[0]?.id).toBe('link_1');
    const undoCountBefore = revoke.getUndoCount();

    // 初始化后 Schema 与规范化后的 innerDefaultSchema 相等，reset 应早退
    reset();
    expect(emit).not.toHaveBeenCalled();
    expect(revoke.getUndoCount()).toBe(undoCountBefore);

    // 编辑后 reset 仍可正确清空并恢复
    pageSchema.schemas[0].children?.push({
      id: 'extra_1',
      props: {},
      type: 'input',
    });
    reset();
    expect(emit).toHaveBeenCalledTimes(1);
    expect(pageSchema.schemas[0].children).toHaveLength(2);
    expect(pageSchema.reactiveRules).toHaveLength(1);
  });

  it('空/缺失 schemas 防御：init/reset/setSelectedNode 不抛错并清空选中与悬停态', () => {
    const emptySchema = {
      schemas: undefined,
    } as unknown as PageSchema;
    const { emit, pageSchema, reset, setSelectedNode, state } =
      createDesignerInstance({ defaultSchema: emptySchema });

    expect(pageSchema.schemas).toEqual([]);
    expect(state.selectedNode).toBeNull();
    expect(state.matched).toEqual([]);
    expect(state.hoverNode).toBeNull();

    setSelectedNode();
    expect(state.selectedNode).toBeNull();
    expect(state.matched).toEqual([]);
    expect(state.hoverNode).toBeNull();

    expect(() => reset()).not.toThrow();
    expect(pageSchema.schemas).toEqual([]);
    expect(state.selectedNode).toBeNull();
    expect(emit).not.toHaveBeenCalled();
  });

  it('formMode 下 reset 不触发 watchEffect 覆写用户切换的 canvasMode', async () => {
    const { pageSchema, reset } = createDesignerInstance({
      canvasMode: 'desktop',
      formMode: true,
      tableJson: [
        {
          primaryKey: 'id',
          tableColumn: [],
          tableName: 'demo_table',
          tableRemark: '演示',
          tableType: 'parent',
        },
      ],
    });

    pageSchema.canvas = { mode: 'tablet', width: '780px' };
    pageSchema.schemas[0].children?.push({
      id: 'extra_1',
      props: {},
      type: 'input',
    });
    reset();
    await nextTick();

    expect(pageSchema.canvas?.mode).toBe('tablet');
    expect(pageSchema.schemas?.[0]?.children).toEqual([]);
  });
});
