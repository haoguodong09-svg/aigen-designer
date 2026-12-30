// 先触发 @aigen-designer/manager 侧求值（hooks ↔ utils ↔ base-ui ↔ manager 存在循环依赖）
import '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports -- side-effect import 必须保持首位
import type {
  DesignerState,
  PageSchema,
  ReactiveRule,
} from '@aigen-designer/types';

import { nextTick } from 'vue';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createPageManager } from '../pageManager';
import { useRevoke } from '../revoke';

function createSimpleSchema(overrides: Partial<PageSchema> = {}): PageSchema {
  return {
    css: '',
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
            field: 'name',
            id: 'name_input',
            props: {},
            type: 'input',
          },
        ],
      },
    ],
    vars: {},
    ...overrides,
  };
}

describe('pageManager 运行态清理与脏状态检测', () => {
  it('reactiveEngine.resetState 清空规则缓存且不把 assignedOriginal 回写到旧表单', () => {
    const pageManager = createPageManager();
    const formData = pageManager.setFormData({ name: '原始值' }, 'default');
    const rules: ReactiveRule[] = [
      {
        effects: { computedValue: '联动值' },
        enabled: true,
        id: 'rule_set_name',
        targetField: 'name',
      },
    ];
    pageManager.setPageSchema({
      css: '',
      methods: {},
      reactiveRules: rules,
      schemas: [
        {
          id: 'root',
          label: '页面',
          props: {},
          type: 'page',
          children: [
            {
              children: [
                {
                  field: 'name',
                  id: 'name_input',
                  props: {},
                  type: 'input',
                },
              ],
              id: 'form_1',
              props: { name: 'default' },
              type: 'form',
            },
          ],
        },
      ],
      vars: {},
    });
    expect(formData.name).toBe('联动值');
    expect(Object.keys(pageManager.reactiveStateMap)).toHaveLength(0);

    // 写入一条 setAttr 派生状态，确认 resetState 一并清空
    pageManager.reactiveStateMap['default:name'] = { hidden: true };
    pageManager.reactiveEngine.resetState();
    expect(pageManager.reactiveStateMap).toEqual({});

    // 规则清空后再次求值：不得通过旧的 assignedOriginal 把「原始值」回写到旧表单
    pageManager.pageSchema.reactiveRules = [];
    pageManager.reactiveEngine.evaluateAllRules();
    expect(formData.name).toBe('联动值');
  });

  it('resetRuntimeState 统一清理表单数据、规则状态、事件总线、待决队列与变量运行态', async () => {
    const pageManager = createPageManager();
    pageManager.setPageSchema(
      createSimpleSchema({
        methods: {
          greet: {
            type: 'JSFunction',
            value: 'function greet() { return "hi"; }',
          },
        },
        reactiveRules: [
          {
            condition: {
              logic: 'AND',
              items: [{ field: 'name', operator: '==', value: 'x' }],
            },
            effects: { hidden: true },
            enabled: true,
            id: 'rule_hide',
            targetField: 'name',
          },
        ],
        vars: {
          count: 1,
          double: {
            accessor: {
              getter: {
                type: 'JSFunction',
                value: 'function getter() { return (vars.count ?? 0) * 2; }',
              },
            },
            defaultValue: 0,
            type: 'StateAccessor',
          },
        },
      }),
    );
    pageManager.setDesignMode(true);

    const pageFormRef = pageManager.pageFormData;
    pageFormRef.name = '页面字段';
    const formData = pageManager.setFormData({ amount: 1 }, 'order');
    formData.amount = 2;
    pageManager.reactiveStateMap['default:name'] = { hidden: true };
    pageManager.enqueuePendingOperation('ghost', {
      args: [],
      methodName: 'setValue',
      timestamp: Date.now(),
    });
    const listener = vi.fn();
    pageManager.onEvent('custom', listener);
    pageManager.emitEvent('custom', 'payload');
    expect(pageManager.hasDirtyRuntimeState()).toBe(true);

    pageManager.resetRuntimeState();

    expect(pageManager.pageFormData).toEqual({});
    expect(Object.keys(pageManager.pageFormData)).toHaveLength(0);
    expect(pageManager.forms.value).toEqual({});
    expect(formData).toEqual({});
    expect(pageManager.reactiveStateMap).toEqual({});
    expect(pageManager.pendingOperations.value).toEqual({});
    expect(pageManager.vars.value).toEqual({});
    expect(pageManager.funcs.value).toEqual({});
    expect(pageManager.scriptError.value).toBeNull();
    // 事件总线的监听器与事件缓存一并清空
    listener.mockClear();
    pageManager.emitEvent('custom', 'after-reset');
    expect(listener).not.toHaveBeenCalled();

    // 旧访问器已卸载：修改已清空变量不会再次触发旧 getter
    pageManager.setVar('count', 10);
    await nextTick();
    expect(pageManager.vars.value.double).toBeUndefined();
  });

  it('hasDirtyRuntimeState 干净初始态为 false，各类运行态残留均能识别', () => {
    const pageManager = createPageManager();
    expect(pageManager.hasDirtyRuntimeState()).toBe(false);

    // setVar 修改运行态变量
    pageManager.setVar('count', 10);
    expect(pageManager.hasDirtyRuntimeState()).toBe(true);
    pageManager.resetRuntimeState();
    expect(pageManager.hasDirtyRuntimeState()).toBe(false);

    // 页面级表单数据
    pageManager.setFormData({ name: 'a' }, 'default');
    expect(pageManager.hasDirtyRuntimeState()).toBe(true);
    pageManager.resetRuntimeState();
    expect(pageManager.hasDirtyRuntimeState()).toBe(false);

    // 具名表单残留键（即使值为空对象也视为残留）
    pageManager.forms.value = { order: {} };
    expect(pageManager.hasDirtyRuntimeState()).toBe(true);
    pageManager.resetRuntimeState();
    expect(pageManager.hasDirtyRuntimeState()).toBe(false);

    // setAttr 写入 reactiveStateMap
    pageManager.reactiveStateMap['default:name'] = { disabled: true };
    expect(pageManager.hasDirtyRuntimeState()).toBe(true);
    pageManager.resetRuntimeState();
    expect(pageManager.hasDirtyRuntimeState()).toBe(false);

    // 待决操作队列
    pageManager.enqueuePendingOperation('ghost', {
      args: [],
      methodName: 'setValue',
      timestamp: Date.now(),
    });
    expect(pageManager.hasDirtyRuntimeState()).toBe(true);
    pageManager.resetRuntimeState();
    expect(pageManager.hasDirtyRuntimeState()).toBe(false);

    // 事件总线缓存
    pageManager.emitEvent('ping', 1);
    expect(pageManager.hasDirtyRuntimeState()).toBe(true);
    pageManager.resetRuntimeState();
    expect(pageManager.hasDirtyRuntimeState()).toBe(false);

    // 事件总线监听
    pageManager.onEvent('ping', () => {});
    expect(pageManager.hasDirtyRuntimeState()).toBe(true);
    pageManager.resetRuntimeState();
    expect(pageManager.hasDirtyRuntimeState()).toBe(false);
  });

  it('hasDirtyRuntimeState 将 vars.value 与当前 vars Schema 预期值比对', () => {
    const pageManager = createPageManager();
    pageManager.setPageSchema(
      createSimpleSchema({
        vars: {
          count: 2,
          label: { type: 'JSExpression', value: '"数量:" + vars.count' },
        },
      }),
    );
    expect(pageManager.vars.value).toEqual({ count: 2, label: '数量:2' });
    expect(pageManager.hasDirtyRuntimeState()).toBe(false);

    pageManager.setVar('count', 5);
    expect(pageManager.hasDirtyRuntimeState()).toBe(true);
  });
});

describe('pageManager syncSchemaRuntime 同步刷新与延迟 watch 抑制', () => {
  it('同步刷新后延迟 watch 不重复执行，且不会覆盖同 tick 的 setVar', async () => {
    const getterSpy = vi.fn();
    (globalThis as Record<string, unknown>).__syncGetterSpy = getterSpy;
    try {
      const pageManager = createPageManager();
      pageManager.setDesignMode(true);
      const schema = createSimpleSchema({
        methods: {
          ping: {
            type: 'JSFunction',
            value: 'function ping() { return 1; }',
          },
        },
        vars: {
          count: 0,
          doubled: {
            accessor: {
              getter: {
                type: 'JSFunction',
                value:
                  'function getter() { globalThis.__syncGetterSpy?.(); return (vars.count ?? 0) * 2; }',
              },
            },
            defaultValue: 0,
            type: 'StateAccessor',
          },
        },
      });
      pageManager.pageSchema.schemas = schema.schemas;
      pageManager.pageSchema.methods = schema.methods;
      pageManager.pageSchema.vars = schema.vars;
      pageManager.syncSchemaRuntime(pageManager.pageSchema);

      expect(pageManager.vars.value).toEqual({ count: 0, doubled: 0 });
      expect(getterSpy).toHaveBeenCalledTimes(1);

      pageManager.setVar('count', 10);
      await nextTick();
      expect(pageManager.vars.value.count).toBe(10);
      expect(pageManager.vars.value.doubled).toBe(20);
      // 延迟 watch 被抑制：未因 pageSchema.vars 赋值重复注册/执行 getter
      expect(getterSpy).toHaveBeenCalledTimes(2);

      // 同 tick 直接写默认空 vars 后再 setVar 也不被覆盖
      pageManager.pageSchema.vars = { count: 3 };
      pageManager.syncSchemaRuntime(pageManager.pageSchema);
      pageManager.setVar('count', 10);
      await nextTick();
      expect(pageManager.vars.value.count).toBe(10);
      expect(pageManager.vars.value.doubled).toBeUndefined();
    } finally {
      delete (globalThis as Record<string, unknown>).__syncGetterSpy;
    }
  });

  it('同 tick 之后用户正常修改 pageSchema.vars 仍由 watcher 同步刷新', async () => {
    const pageManager = createPageManager();
    pageManager.setDesignMode(true);
    pageManager.syncSchemaRuntime(pageManager.pageSchema);
    await nextTick();

    pageManager.pageSchema.vars = { count: 42 };
    await nextTick();
    expect(pageManager.vars.value).toEqual({ count: 42 });
  });
});

describe('useRevoke 撤销链同步提交与 flush', () => {
  const mockState: DesignerState = {
    disabledHover: false,
    hoverNode: null,
    matched: [],
    selectedNode: null,
  };
  const mockSetSelectedNode = vi.fn();

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('flush 立即同步提交防抖窗口内挂起编辑', () => {
    vi.useFakeTimers();
    const pageSchema: any = { schemas: [] };
    const revoke = useRevoke(pageSchema, mockState, mockSetSelectedNode);

    revoke.push('初始化', true);
    expect(revoke.currentRecord.value?.type).toBe('初始化');

    pageSchema.schemas.push({ id: '1', type: 'input' });
    revoke.push('编辑组件');
    // 防抖尚未到期，当前记录仍是初始化基线
    expect(revoke.currentRecord.value?.type).toBe('初始化');
    expect(revoke.flush()).toBe(true);
    expect(revoke.currentRecord.value?.type).toBe('编辑组件');
    expect(revoke.currentRecord.value?.diff).toBeDefined();
    expect(revoke.flush()).toBe(false);

    // 推进时钟不应产生重复记录
    vi.advanceTimersByTime(200);
    expect(revoke.currentRecord.value?.type).toBe('编辑组件');
    revoke.undo();
    expect(pageSchema.schemas).toHaveLength(0);
  });

  it('Worker 可用时重要操作同步落链，立即 undo 不丢失刚提交的重置记录', () => {
    const postMessage = vi.fn();
    class FakeWorker {
      addEventListener() {}
      postMessage(data: unknown) {
        postMessage(data);
      }
      terminate() {}
    }
    vi.stubGlobal('Worker', FakeWorker);

    const pageSchema: any = { schemas: [] };
    const revoke = useRevoke(pageSchema, mockState, mockSetSelectedNode);
    try {
      revoke.push('初始化', true);
      pageSchema.schemas.push({ id: '1', type: 'input' });
      revoke.push('编辑组件', true);
      expect(revoke.currentRecord.value?.type).toBe('编辑组件');
      expect(revoke.recordList.value).toHaveLength(1);

      // 立即撤销：刚提交的编辑记录已同步落链，应准确还原到上一步
      expect(revoke.undo()).toBe(true);
      expect(pageSchema.schemas).toHaveLength(0);

      // 重做恢复编辑后状态
      expect(revoke.redo()).toBe(true);
      expect(pageSchema.schemas).toHaveLength(1);
    } finally {
      revoke.dispose();
    }
  });

  it('Worker 可用时 flush 仍同步计算 diff，不等待异步回调', () => {
    class FakeWorker {
      addEventListener() {}
      postMessage() {}
      terminate() {}
    }
    vi.stubGlobal('Worker', FakeWorker);

    const pageSchema: any = { schemas: [] };
    const revoke = useRevoke(pageSchema, mockState, mockSetSelectedNode);
    try {
      revoke.push('初始化', true);
      pageSchema.schemas.push({ id: '1', type: 'input' });
      revoke.push('编辑组件');
      expect(revoke.flush()).toBe(true);
      expect(revoke.currentRecord.value?.type).toBe('编辑组件');
      expect(revoke.currentRecord.value?.diff).toBeDefined();
      expect(revoke.undo()).toBe(true);
      expect(pageSchema.schemas).toHaveLength(0);
    } finally {
      revoke.dispose();
    }
  });
});
