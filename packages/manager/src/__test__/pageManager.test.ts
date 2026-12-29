// 先触发 @aigen-designer/manager 侧求值（hooks ↔ utils ↔ base-ui ↔ manager 存在
// 循环依赖，与 hooks/__test__ 下既有测试的 workaround 一致），避免 useFormSchema 等
// hooks 导出在循环中拿到未初始化绑定
import '@aigen-designer/manager';

// eslint-disable-next-line perfectionist/sort-imports -- side-effect import 必须保持首位（见上方循环依赖说明），重排会导致 useFormSchema 未初始化
import type { ConditionGroup } from '@aigen-designer/types';

import { describe, expect, it, vi } from 'vitest';

import { createPageManager } from '../pageManager';

describe('pageManager.doActions 动作级启停用（enabled）', () => {
  it('enabled === false 的动作被跳过，其余动作照常执行', () => {
    const pageManager = createPageManager();
    const calls: string[] = [];
    pageManager.funcs.value = {
      record: () => {
        calls.push('record');
      },
    };

    pageManager.doActions([
      { enabled: false, methodName: 'record', type: 'custom' },
      { methodName: 'record', type: 'custom' },
      { enabled: true, methodName: 'record', type: 'custom' },
    ]);

    expect(calls).toEqual(['record', 'record']);
  });

  it('缺省 enabled（undefined）视为启用，兼容旧数据', () => {
    const pageManager = createPageManager();
    let called = 0;
    pageManager.funcs.value = {
      bump: () => {
        called += 1;
      },
    };

    pageManager.doActions([{ methodName: 'bump', type: 'custom' }]);

    expect(called).toBe(1);
  });

  it('全部停用时整条动作链不执行任何动作', () => {
    const pageManager = createPageManager();
    let called = 0;
    pageManager.funcs.value = {
      bump: () => {
        called += 1;
      },
    };

    pageManager.doActions([
      { enabled: false, methodName: 'bump', type: 'custom' },
      { enabled: false, methodName: 'bump', type: 'custom' },
    ]);

    expect(called).toBe(0);
  });
});

describe('pageManager.doActions 延迟执行（delay）', () => {
  it('delay 动作延迟执行，动作链其他动作不受影响', () => {
    vi.useFakeTimers();
    try {
      const pageManager = createPageManager();
      const calls: string[] = [];
      pageManager.funcs.value = {
        record: () => {
          calls.push('record');
        },
      };

      pageManager.doActions([
        { delay: 100, methodName: 'record', type: 'custom' },
        { methodName: 'record', type: 'custom' },
      ]);

      // 未推进时钟前：仅立即动作执行
      expect(calls).toEqual(['record']);
      // 推进 100ms：延迟动作执行
      vi.advanceTimersByTime(100);
      expect(calls).toEqual(['record', 'record']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('delay 为 0 或缺省时不延迟，立即执行', () => {
    vi.useFakeTimers();
    try {
      const pageManager = createPageManager();
      let called = 0;
      pageManager.funcs.value = {
        bump: () => {
          called += 1;
        },
      };

      pageManager.doActions([
        { delay: 0, methodName: 'bump', type: 'custom' },
        { methodName: 'bump', type: 'custom' },
      ]);

      expect(called).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('pageManager.doActions 条件求值（condition）', () => {
  it('condition 不满足时动作被跳过，满足时执行', () => {
    const pageManager = createPageManager();
    const calls: string[] = [];
    pageManager.funcs.value = {
      record: () => {
        calls.push('record');
      },
    };
    pageManager.setFormData({ amount: 5 });

    pageManager.doActions([
      {
        condition: {
          logic: 'AND',
          items: [{ field: 'amount', operator: '>', value: 10 }],
        },
        methodName: 'record',
        type: 'custom',
      },
      {
        condition: {
          logic: 'AND',
          items: [{ field: 'amount', operator: '>', value: 1 }],
        },
        methodName: 'record',
        type: 'custom',
      },
    ]);

    // 仅第二个动作（条件满足）执行
    expect(calls).toEqual(['record']);
  });

  it('condition 结构非法（fail-safe）时跳过该动作，不中断动作链', () => {
    const pageManager = createPageManager();
    const calls: string[] = [];
    pageManager.funcs.value = {
      record: () => {
        calls.push('record');
      },
    };

    pageManager.doActions([
      {
        condition: { logic: 'AND', items: 'bad' } as unknown as ConditionGroup,
        methodName: 'record',
        type: 'custom',
      },
      { methodName: 'record', type: 'custom' },
    ]);

    expect(calls).toEqual(['record']);
  });

  it('无条件动作照常执行（兼容旧数据）', () => {
    const pageManager = createPageManager();
    let called = 0;
    pageManager.funcs.value = {
      bump: () => {
        called += 1;
      },
    };

    pageManager.doActions([{ methodName: 'bump', type: 'custom' }]);

    expect(called).toBe(1);
  });
});

describe('pageManager 全局变量（vars）', () => {
  it('setVar/getVar 读写全局变量', () => {
    const pageManager = createPageManager();

    expect(pageManager.getVar('a')).toBeUndefined();

    pageManager.setVar('a', 1);
    expect(pageManager.getVar('a')).toBe(1);

    pageManager.setVar('a', { nested: true });
    expect(pageManager.getVar('a')).toEqual({ nested: true });
  });

  it('doActions 表达式计算可读取 $vars 上下文', () => {
    const pageManager = createPageManager();
    const calls: unknown[] = [];
    pageManager.funcs.value = {
      record: (value: unknown) => {
        calls.push(value);
      },
    };
    pageManager.setVar('discount', 0.5);

    pageManager.doActions([
      {
        args: JSON.stringify([
          { __isExpression__: true, content: '$vars.discount' },
        ]),
        methodName: 'record',
        type: 'custom',
      },
    ]);

    expect(calls).toEqual([0.5]);
  });
});

describe('pageManager 页面事件总线（emitEvent/onEvent）', () => {
  it('注册 handler 后 emit 触发，携带 payload', () => {
    const pageManager = createPageManager();
    const received: unknown[] = [];
    pageManager.onEvent('order-changed-test', (payload: unknown) => {
      received.push(payload);
    });

    pageManager.emitEvent('order-changed-test', { id: 1 });

    expect(received).toEqual([{ id: 1 }]);
  });

  it('未监听的事件 emit 不报错', () => {
    const pageManager = createPageManager();

    expect(() => pageManager.emitEvent('no-listener-test', 1)).not.toThrow();
  });
});

describe('pageManager.setPageMethods 函数上下文 this 绑定与 this.vars', () => {
  it('function 声明调用时正确绑定 this，支持 this.vars 读写及 this.setVar/this.find（不污染 this.state）', () => {
    const pageManager = createPageManager();
    pageManager.setPageSchema({
      methods: {
        calc: {
          type: 'JSFunction',
          value: `function calc() {
            const cur = this.vars.count || 0;
            this.vars.count = cur + 33;
            this.setVar('label', '共 ' + this.vars.count + ' 小时');
            return {
              keys: Object.keys(this.vars),
              hasFind: typeof this.find === 'function',
              stateLeaked: 'count' in this.state,
              count: this.getVar('count'),
              label: this.getVar('label'),
            };
          }`,
        },
      },
      schemas: [{ id: 'root', type: 'page' }],
      vars: {
        count: 0,
        label: '',
      },
    });
    pageManager.setPageMethods(pageManager.pageSchema.methods);

    // 模拟 actionExecutionEngine 以无 receiver 形式调用 customFunc(...args)
    const result = pageManager.doActions([
      { methodName: 'calc', type: 'custom' },
    ]);
    expect(result).toBeInstanceOf(Promise);
    return result.then((res: { finalResult: Record<string, unknown> }) => {
      expect(res.finalResult).toMatchObject({
        count: 33,
        hasFind: true,
        label: '共 33 小时',
        stateLeaked: false,
      });
      expect(res.finalResult.keys).toEqual(
        expect.arrayContaining(['count', 'label']),
      );
      expect(pageManager.getVar('count')).toBe(33);
      expect(pageManager.getVar('label')).toBe('共 33 小时');
    });
  });

  it('find(name) 在未命中 id 时回退匹配 props.name，且缺失组件 validate() 必须 reject', async () => {
    const pageManager = createPageManager();
    const mockValidate = vi.fn().mockResolvedValue({ ok: true });
    pageManager.setPageSchema({
      schemas: [
        {
          id: 'form_6n6o69',
          props: { name: 'leave_form' },
          type: 'form',
        },
      ],
    });
    pageManager.addComponentInstance('form_6n6o69', {
      exposed: {
        getData: () => ({ name: '张三' }),
        validate: mockValidate,
      },
    } as any);

    // 传入 props.name 仍能命中真实 form_6n6o69 实例
    const proxy = pageManager.find('leave_form');
    expect(proxy.getData()).toEqual({ name: '张三' });
    await expect(proxy.validate()).resolves.toEqual({ ok: true });
    expect(mockValidate).toHaveBeenCalledTimes(1);

    // 完全不存在的表单：validate 必须 reject，避免假阳性放行空表单
    const missing = pageManager.find('ghost_form');
    await expect(missing.validate()).rejects.toThrow(/ghost_form/);
    await expect(missing.getData()).resolves.toEqual({});
  });

  it('兄弟方法可通过 this.<methodName>() 互调（批量编译与逐个降级编译均生效），且不覆盖保留键', async () => {
    const pageManager = createPageManager();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // 1) 正常批量编译路径 + 保留键 find 防护
      pageManager.setPageSchema({
        methods: {
          compute: {
            type: 'JSFunction',
            value: `function compute(n) {
              return {
                value: n * this.getMultiplier(),
                findIsCore: this.find('missing_id').getData !== undefined,
              };
            }`,
          },
          find: {
            type: 'JSFunction',
            value: 'function find() { return "user_find"; }',
          },
          getMultiplier: {
            type: 'JSFunction',
            value: 'function getMultiplier() { return this.vars.factor || 2; }',
          },
        },
        schemas: [{ id: 'root', type: 'page' }],
        vars: { factor: 3 },
      });
      pageManager.setPageMethods(pageManager.pageSchema.methods);
      const batchRes = await pageManager.doActions([
        { args: JSON.stringify([4]), methodName: 'compute', type: 'custom' },
      ]);
      expect(batchRes.finalResult).toEqual({ findIsCore: true, value: 12 });
      expect(pageManager.funcs.value.find()).toBe('user_find');

      // 2) 含语法错误方法触发逐个降级编译路径时，合法兄弟方法仍可通过 this 互调
      pageManager.setPageSchema({
        methods: {
          brokenSyntax: {
            type: 'JSFunction',
            value: 'function brokenSyntax( {',
          },
          handleQuery: {
            type: 'JSFunction',
            value: 'function handleQuery() { return this.refreshTable(); }',
          },
          refreshTable: {
            type: 'JSFunction',
            value:
              'function refreshTable() { this.vars.refreshed = (this.vars.refreshed || 0) + 1; return this.vars.refreshed; }',
          },
        },
        schemas: [{ id: 'root', type: 'page' }],
        vars: { refreshed: 0 },
      });
      pageManager.setPageMethods(pageManager.pageSchema.methods);
      const fallbackRes = await pageManager.doActions([
        { methodName: 'handleQuery', type: 'custom' },
      ]);
      expect(fallbackRes.finalResult).toBe(1);
      expect(pageManager.getVar('refreshed')).toBe(1);
      expect(pageManager.funcs.value.brokenSyntax).toBeUndefined();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('客户列表全流程集成：initData / refreshTable / handleQuery / handleReset / handlePageChange / handleSelectionChange / handleDeleteRow / handleBatchDelete', async () => {
    const pageManager = createPageManager();
    const initialRows = Array.from({ length: 24 }, (_, idx) => ({
      id: `C${String(idx + 1).padStart(3, '0')}`,
      name: idx % 3 === 0 ? `星辰科技-${idx + 1}` : `远航贸易-${idx + 1}`,
      status: idx % 2 === 0 ? 'active' : 'inactive',
    }));

    pageManager.setPageSchema({
      methods: {
        handleBatchDelete: {
          type: 'JSFunction',
          value: `function handleBatchDelete() {
            const removeSet = new Set(this.vars.selectedIds || []);
            this.vars.allCustomers = (this.vars.allCustomers || []).filter((item) => !removeSet.has(item.id));
            this.vars.selectedIds = [];
            return this.refreshTable();
          }`,
        },
        handleDeleteRow: {
          type: 'JSFunction',
          value: `function handleDeleteRow(id) {
            this.vars.allCustomers = (this.vars.allCustomers || []).filter((item) => item.id !== id);
            this.vars.selectedIds = (this.vars.selectedIds || []).filter((sid) => sid !== id);
            return this.refreshTable();
          }`,
        },
        handlePageChange: {
          type: 'JSFunction',
          value: `function handlePageChange(nextPage) {
            this.vars.page = nextPage;
            return this.refreshTable();
          }`,
        },
        handleQuery: {
          type: 'JSFunction',
          value: `function handleQuery(params) {
            this.vars.keyword = (params && params.keyword) || '';
            this.vars.statusFilter = (params && params.status) || '';
            this.vars.page = 1;
            return this.refreshTable();
          }`,
        },
        handleReset: {
          type: 'JSFunction',
          value: `function handleReset() {
            this.vars.keyword = '';
            this.vars.statusFilter = '';
            this.vars.page = 1;
            this.vars.selectedIds = [];
            return this.refreshTable();
          }`,
        },
        handleSelectionChange: {
          type: 'JSFunction',
          value: `function handleSelectionChange(ids) {
            this.vars.selectedIds = Array.isArray(ids) ? ids.slice() : [];
            return this.vars.selectedIds.length;
          }`,
        },
        initData: {
          type: 'JSFunction',
          value: `function initData(rows) {
            this.vars.allCustomers = rows.slice();
            this.vars.page = 1;
            this.vars.pageSize = 10;
            this.vars.keyword = '';
            this.vars.statusFilter = '';
            this.vars.selectedIds = [];
            return this.refreshTable();
          }`,
        },
        refreshTable: {
          type: 'JSFunction',
          value: `function refreshTable() {
            const kw = String(this.vars.keyword || '').trim();
            const st = String(this.vars.statusFilter || '').trim();
            const filtered = (this.vars.allCustomers || []).filter((item) => {
              const hitKw = !kw || item.name.includes(kw) || item.id.includes(kw);
              const hitSt = !st || item.status === st;
              return hitKw && hitSt;
            });
            const pageSize = this.vars.pageSize || 10;
            const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
            const page = Math.min(Math.max(1, this.vars.page || 1), totalPages);
            this.vars.page = page;
            this.vars.total = filtered.length;
            const start = (page - 1) * pageSize;
            this.vars.tableData = filtered.slice(start, start + pageSize);
            return {
              page,
              rows: this.vars.tableData.length,
              total: filtered.length,
            };
          }`,
        },
      },
      schemas: [{ id: 'root', type: 'page' }],
      vars: {
        allCustomers: [],
        keyword: '',
        page: 1,
        pageSize: 10,
        selectedIds: [],
        statusFilter: '',
        tableData: [],
        total: 0,
      },
    });
    pageManager.setPageMethods(pageManager.pageSchema.methods);

    // 初始化 24 条数据，第 1 页 10 条
    await pageManager.doActions([
      {
        args: JSON.stringify([initialRows]),
        methodName: 'initData',
        type: 'custom',
      },
    ]);
    expect(pageManager.getVar('total')).toBe(24);
    expect((pageManager.getVar('tableData') as unknown[]).length).toBe(10);

    // 查询“星辰科技”（idx % 3 === 0 -> 8 条）
    await pageManager.doActions([
      {
        args: JSON.stringify([{ keyword: '星辰科技', status: 'active' }]),
        methodName: 'handleQuery',
        type: 'custom',
      },
    ]);
    expect(pageManager.getVar('total')).toBe(4);
    expect(
      (pageManager.getVar('tableData') as Array<{ name: string }>).every((r) =>
        r.name.includes('星辰科技'),
      ),
    ).toBe(true);

    // 重置回到 24 条
    await pageManager.doActions([
      { methodName: 'handleReset', type: 'custom' },
    ]);
    expect(pageManager.getVar('total')).toBe(24);

    // 切换到第 2 页
    await pageManager.doActions([
      {
        args: JSON.stringify([2]),
        methodName: 'handlePageChange',
        type: 'custom',
      },
    ]);
    expect(pageManager.getVar('page')).toBe(2);
    expect(
      (pageManager.getVar('tableData') as Array<{ id: string }>)[0].id,
    ).toBe('C011');

    // 删除单行 C011 -> 剩余 23 条
    await pageManager.doActions([
      {
        args: JSON.stringify(['C011']),
        methodName: 'handleDeleteRow',
        type: 'custom',
      },
    ]);
    expect(pageManager.getVar('total')).toBe(23);

    // 选中并批量删除 3 行 -> 剩余 20 条
    await pageManager.doActions([
      {
        args: JSON.stringify([['C012', 'C013', 'C014']]),
        methodName: 'handleSelectionChange',
        type: 'custom',
      },
      { methodName: 'handleBatchDelete', type: 'custom' },
    ]);
    expect(pageManager.getVar('total')).toBe(20);
    expect(pageManager.getVar('selectedIds')).toEqual([]);
  });

  it('V5-BUG-01：find(name, "props.name") 未挂载时仍返回 Proxy；同步写入 forms store 且仅跨壳实例回放 clearValidate（不重复回放写操作）', async () => {
    const pageManager = createPageManager();
    pageManager.setPageSchema({
      schemas: [
        {
          id: 'form_modal',
          type: 'modal',
          children: [
            {
              id: 'supplier_form',
              props: { name: 'supplierFormRef' },
              type: 'form',
            },
          ],
        },
      ],
    });

    // 1) 完全不存在的节点仍返回 null
    expect(pageManager.find('nonexistentForm', 'props.name')).toBeNull();

    // 2) Schema 中存在但尚未挂载（Modal 未打开）时，按 props.name 查询仍返回 SafeComponentProxy
    const proxy = pageManager.find('supplierFormRef', 'props.name');
    expect(proxy).toBeTruthy();

    // 3) 模拟 openAddModal()：先 resetData / setData / clearValidate，再 open modal
    await proxy.resetData();
    const queuedRes = await proxy.setData({
      code: 'SUP-2024-039',
      rating: 3,
      status: '待审核',
    });
    await proxy.clearValidate();
    expect(queuedRes).toEqual({ queued: true, success: true });
    // forms store 已同步包含最新数据
    expect(proxy.getData()).toEqual({
      code: 'SUP-2024-039',
      rating: 3,
      status: '待审核',
    });

    // 4) 模拟 AigenNode setup() 阶段先注册未暴露表单方法的壳实例 → 队列不得被丢弃
    pageManager.addComponentInstance('supplier_form', {
      __isShellInstance: true,
      exposed: { __isShellInstance: true },
    } as any);

    // 5) 模拟真实 AigenForm @vue:mounted 后注册完整 exposed → 仅回放 clearValidate，不重复回放 resetData/setData
    const calls: Array<[string, unknown?]> = [];
    pageManager.addComponentInstance('supplier_form', {
      exposed: {
        clearValidate: () => calls.push(['clearValidate']),
        resetData: () => calls.push(['resetData']),
        setData: (payload: Record<string, unknown>) =>
          calls.push(['setData', payload]),
      },
    } as any);

    expect(calls).toEqual([['clearValidate']]);
    expect(pageManager.pendingOperations.value.supplier_form).toEqual([]);
  });

  it('V7-P0-01：表格插槽动作 args:["row"] / ["row.id"] 安全解析为行对象与字段；非表格插槽保留字面量字符串', async () => {
    const pageManager = createPageManager();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const received: unknown[] = [];
      pageManager.funcs.value = {
        capture: (val: unknown) => {
          received.push(val);
        },
      };
      const rowObj = { id: 'WO20240001', orderNo: 'WO20240001' };

      // 1) 表格插槽作用域内：JSExpression 与裸字符串 "row" / "row.id" 均能命中真实行数据
      await pageManager.doActions(
        [
          {
            args: [{ type: 'JSExpression', value: 'row' }],
            methodName: 'capture',
            type: 'custom',
          },
        ],
        'default',
        { record: rowObj, row: rowObj, rowIndex: 0, text: undefined },
      );
      await pageManager.doActions(
        [{ args: ['row'], methodName: 'capture', type: 'custom' }],
        'default',
        { record: rowObj, row: rowObj, rowIndex: 0, text: undefined },
      );
      await pageManager.doActions(
        [{ args: ['row.id'], methodName: 'capture', type: 'custom' }],
        'default',
        { record: rowObj, row: rowObj, rowIndex: 0, text: undefined },
      );

      // 2) 非表格插槽作用域：普通字符串 "row" 保持字面量不被误求值
      await pageManager.doActions([
        { args: ['row'], methodName: 'capture', type: 'custom' },
      ]);

      expect(received).toEqual([rowObj, rowObj, 'WO20240001', 'row']);
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('R2-02：表格插槽动作 args 中的 JSExpression $event 正确解析为原始事件载荷并支持行内编辑重算', async () => {
    const pageManager = createPageManager();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const calls: unknown[][] = [];
      pageManager.funcs.value = {
        recalcDetailAmounts: (...args: unknown[]) => {
          calls.push(args);
        },
      };
      const rowObj = { id: 'row_1', itemName: '旧名称', price: 100, qty: 12 };

      // 1) InputNumber 数值直传场景：onChange(20) + tableRowScope
      await pageManager.doActions(
        [
          {
            args: [
              { type: 'JSExpression', value: 'row.id' },
              'qty',
              { type: 'JSExpression', value: '$event' },
            ],
            methodName: 'recalcDetailAmounts',
            type: 'custom',
          },
        ],
        'default',
        20,
        { record: rowObj, row: rowObj, rowIndex: 0, text: 12 },
      );

      // 2) Input 原生 Event 载荷场景：$event?.target?.value ?? $event
      await pageManager.doActions(
        [
          {
            args: [
              { type: 'JSExpression', value: 'row.id' },
              'itemName',
              {
                type: 'JSExpression',
                value: '$event?.target?.value ?? $event',
              },
            ],
            methodName: 'recalcDetailAmounts',
            type: 'custom',
          },
        ],
        'default',
        { target: { value: '新物资名称' } },
        { record: rowObj, row: rowObj, rowIndex: 0, text: '旧名称' },
      );

      expect(calls).toEqual([
        ['row_1', 'qty', 20],
        ['row_1', 'itemName', '新物资名称'],
      ]);
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('R3-O1：动作 args 中被双重引号包裹的静态字符串参数自动安全解包并告警', async () => {
    const pageManager = createPageManager();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const calls: unknown[][] = [];
      pageManager.funcs.value = {
        updateCell: (...args: unknown[]) => {
          calls.push(args);
        },
      };
      const rowObj = { id: 'row_1', qty: 12 };

      await pageManager.doActions(
        [
          {
            args: [
              { type: 'JSExpression', value: 'row.id' },
              '"qty"',
              { type: 'JSExpression', value: '$event' },
            ],
            methodName: 'updateCell',
            type: 'custom',
          },
          {
            args: [
              { type: 'JSExpression', value: 'row.id' },
              "'price'",
              { type: 'JSExpression', value: '$event' },
            ],
            methodName: 'updateCell',
            type: 'custom',
          },
        ],
        'default',
        13,
        { record: rowObj, row: rowObj, rowIndex: 0, text: 12 },
      );

      expect(calls).toEqual([
        ['row_1', 'qty', 13],
        ['row_1', 'price', 13],
      ]);
      expect(warnSpy).toHaveBeenCalledTimes(2);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('Round 8：applyVarsSchema 拓扑排序解决倒序 JSExpression 依赖，检测循环依赖，支持 accessor.getter 响应筛选/翻页', () => {
    const pageManager = createPageManager();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const mockRows = Array.from({ length: 36 }, (_, idx) => ({
        id: `RK${String(idx + 1).padStart(3, '0')}`,
        supplier: idx % 3 === 0 ? '华鑫机电' : '鼎盛科技',
      }));

      // 1) 故意倒序声明：total -> tableData -> filteredData -> allData
      pageManager.applyVarsSchema({
        allData: mockRows,
        filteredData: { type: 'JSExpression', value: 'vars.allData' },
        tableData: {
          type: 'JSExpression',
          value: 'vars.filteredData.slice(0, 10)',
        },
        total: { type: 'JSExpression', value: 'vars.filteredData.length' },
      });
      expect(pageManager.getVar('total')).toBe(36);
      expect((pageManager.getVar('tableData') as unknown[]).length).toBe(10);

      // 2) 循环依赖告警且不死循环/不抛异常
      pageManager.applyVarsSchema({
        a: { type: 'JSExpression', value: 'vars.b + 1' },
        b: { type: 'JSExpression', value: 'vars.a + 1' },
      });
      expect(
        warnSpy.mock.calls.some((args) => String(args[0]).includes('循环依赖')),
      ).toBe(true);

      // 3) accessor.getter 随 filterKeyword / page 响应重算
      pageManager.applyVarsSchema({
        allData: mockRows,
        filteredData: {
          accessor: {
            getter: {
              type: 'JSFunction',
              value:
                'function getter() { const kw = String(vars.filterKeyword || "").trim(); return (vars.allData || []).filter(r => !kw || r.supplier.includes(kw)); }',
            },
          },
          defaultValue: [],
        },
        filterKeyword: '',
        page: 1,
        pageSize: 10,
        tableData: {
          accessor: {
            getter: {
              type: 'JSFunction',
              value:
                'function getter() { const s = (vars.page - 1) * vars.pageSize; return (vars.filteredData || []).slice(s, s + vars.pageSize); }',
            },
          },
          defaultValue: [],
        },
        total: {
          accessor: {
            getter: {
              type: 'JSFunction',
              value:
                'function getter() { return (vars.filteredData || []).length; }',
            },
          },
          defaultValue: 0,
        },
      });
      expect(pageManager.getVar('total')).toBe(36);
      expect((pageManager.getVar('tableData') as unknown[]).length).toBe(10);

      pageManager.setVar('filterKeyword', '华鑫');
      expect(pageManager.getVar('total')).toBe(12);
      pageManager.setVar('page', 2);
      expect((pageManager.getVar('tableData') as unknown[]).length).toBe(2);
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe('P1-01 / P2-04 / P3-01：表单基线重置、作用域隔离与 $confirm', () => {
  it('collectFormInitialData 递归收集隐藏/未挂载字段默认值，且跳过嵌套 form/subform', () => {
    const pageManager = createPageManager();
    pageManager.setPageSchema({
      schemas: [
        {
          id: 'reimburse_form_node',
          props: { name: 'reimburse_form' },
          type: 'form',
          children: [
            {
              field: 'type',
              id: 'field_type',
              props: { defaultValue: 'general' },
              type: 'select',
            },
            {
              children: [
                {
                  field: 'trip.city',
                  id: 'field_trip_city',
                  props: { defaultValue: '北京', hidden: true },
                  type: 'input',
                },
              ],
              id: 'grid_hidden',
              props: { hidden: true },
              type: 'row',
            },
            {
              children: [
                {
                  field: 'nestedOnly',
                  id: 'field_nested',
                  props: { defaultValue: 'should-skip' },
                  type: 'input',
                },
              ],
              id: 'inner_form',
              props: { name: 'inner_form' },
              type: 'form',
            },
            {
              children: [
                {
                  field: 'subItem',
                  id: 'field_sub',
                  props: { defaultValue: 'should-skip-sub' },
                  type: 'input',
                },
              ],
              field: 'items',
              id: 'sub_form',
              type: 'subform',
            },
          ],
        },
      ],
    });

    expect(pageManager.collectFormInitialData('reimburse_form')).toEqual({
      trip: { city: '北京' },
      type: 'general',
    });
    expect(pageManager.collectFormInitialData('missing_form')).toEqual({});
  });

  it('replaceFormData 与 resetFormData 原子删除陈旧/多余键并保持响应式对象引用身份', () => {
    const pageManager = createPageManager();
    pageManager.setPageSchema({
      schemas: [
        {
          id: 'reimburse_form_node',
          props: { name: 'reimburse_form' },
          type: 'form',
          children: [
            {
              field: 'type',
              id: 'field_type',
              props: { defaultValue: 'general' },
              type: 'select',
            },
            {
              field: 'note',
              id: 'field_note',
              props: { defaultValue: '' },
              type: 'input',
            },
          ],
        },
      ],
    });

    const formRef = pageManager.setFormData(
      {
        amount: 888,
        approvalComment: '同意',
        trip: { city: '上海', days: 3 },
        type: 'trip',
      },
      'reimburse_form',
    );

    // 1) replaceFormData：删除不在新数据中的旧键，保持同一引用
    pageManager.replaceFormData({ type: 'meal' }, 'reimburse_form');
    expect(pageManager.forms.value.reimburse_form).toBe(formRef);
    expect(formRef).toEqual({ type: 'meal' });
    expect('amount' in formRef).toBe(false);
    expect('approvalComment' in formRef).toBe(false);
    expect('trip' in formRef).toBe(false);

    // 2) setFormData 默认合并模式不删除已有键
    pageManager.setFormData({ approvalComment: '复核' }, 'reimburse_form');
    expect(formRef).toEqual({ approvalComment: '复核', type: 'meal' });

    // 3) resetFormData 原子重置为 Schema 默认基线并删除多余键
    formRef.extraStale = 'stale';
    const snapshot = pageManager.resetFormData('reimburse_form');
    expect(pageManager.forms.value.reimburse_form).toBe(formRef);
    expect(snapshot).toEqual({ note: '', type: 'general' });
    expect(formRef).toEqual({ note: '', type: 'general' });
    expect('approvalComment' in formRef).toBe(false);
    expect('extraStale' in formRef).toBe(false);
  });

  it('resolveFieldName 与 resolveTargetFormData 严格遵守具名 scopeName，不跨表单串写', () => {
    const pageManager = createPageManager();
    const queryForm = pageManager.setFormData({ type: 'all' }, 'query_form');
    const reimburseForm = pageManager.setFormData(
      { type: 'general' },
      'reimburse_form',
    );

    pageManager.setPageSchema({
      schemas: [
        {
          id: 'form_q',
          props: { name: 'query_form' },
          type: 'form',
          children: [
            { field: 'type', id: 'q_type', type: 'select' },
            { field: 'onlyQuery', id: 'q_only', type: 'input' },
          ],
        },
        {
          id: 'form_r',
          props: { name: 'reimburse_form' },
          type: 'form',
          children: [
            { field: 'type', id: 'r_type', type: 'select' },
            { field: 'onlyReimburse', id: 'r_only', type: 'input' },
          ],
        },
      ],
    });

    pageManager.setFieldValue('r_type', 'trip', 'reimburse_form');
    expect(reimburseForm.type).toBe('trip');
    expect(queryForm.type).toBe('all');

    // 在 query_form 作用域下尝试写入 reimburse_form 的节点，不得串写到 reimburseForm
    pageManager.setFieldValue('r_only', 'leak', 'query_form');
    expect(
      (reimburseForm as Record<string, unknown>).onlyReimburse,
    ).toBeUndefined();
    expect(pageManager.resolveFieldName('r_only', 'query_form')).toBe('r_only');
    expect(pageManager.resolveFieldName('r_only', 'reimburse_form')).toBe(
      'onlyReimburse',
    );
  });

  it('pageManager baseContext 暴露 $confirm，委托 pluginManager.global.$confirm 并在缺失时返回 false', async () => {
    const pageManager = createPageManager();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { pluginManager } = await import('../pluginManager');
    const prevConfirm = (pluginManager.global as Record<string, unknown>)
      .$confirm;

    try {
      delete (pluginManager.global as Record<string, unknown>).$confirm;
      pageManager.setPageMethods({
        ask: {
          type: 'JSFunction',
          value:
            'async function ask(opts) { return await this.$confirm(opts); }',
        },
      });

      // 未注册时安全返回 false
      const missingRes = await pageManager.doActions([
        {
          args: JSON.stringify(['确认删除？']),
          methodName: 'ask',
          type: 'custom',
        },
      ]);
      expect(missingRes.finalResult).toBe(false);

      // 注册后透传参数并返回布尔 Promise
      const mockConfirm = vi.fn().mockResolvedValue(true);
      (pluginManager.global as Record<string, unknown>).$confirm = mockConfirm;
      const okRes = await pageManager.doActions([
        {
          args: JSON.stringify([{ danger: true, title: '删除确认' }]),
          methodName: 'ask',
          type: 'custom',
        },
      ]);
      expect(mockConfirm).toHaveBeenCalledWith({
        danger: true,
        title: '删除确认',
      });
      expect(okRes.finalResult).toBe(true);
    } finally {
      if (prevConfirm === undefined) {
        delete (pluginManager.global as Record<string, unknown>).$confirm;
      } else {
        (pluginManager.global as Record<string, unknown>).$confirm =
          prevConfirm;
      }
      warnSpy.mockRestore();
    }
  });

  it('未挂载表单代理支持 replaceData 排队并同步写入 forms store，紧随其后的 getData 同步可读（N1）', async () => {
    const pageManager = createPageManager();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      pageManager.setPageSchema({
        schemas: [
          {
            id: 'purchase_form',
            props: { name: 'purchaseForm' },
            type: 'form',
            children: [
              { field: 'amount', id: 'pf_amount', input: true, type: 'number' },
              {
                field: 'taxRate',
                id: 'pf_tax_rate',
                input: true,
                props: { defaultValue: 13 },
                type: 'number',
              },
            ],
          },
        ],
      });

      // 表单尚未挂载（例如 destroyOnClose 弹窗刚打开）
      const formProxy = pageManager.find('purchase_form');
      await formProxy.replaceData({ amount: 268_000, taxRate: 6 });

      // 应已同步写入 pageManager.forms 且同步 getData 可见（非 Promise / 非空对象），
      // 仅入队 clearValidate（不再重复排队 replaceData）
      const data = formProxy.getData();
      expect(data).toEqual({ amount: 268_000, taxRate: 6 });
      expect(
        pageManager.pendingOperations.value.purchase_form?.map(
          (op: { methodName: string }) => op.methodName,
        ),
      ).toEqual(['clearValidate']);

      // resetData 同样立即重置到 Schema 默认基线且不重复堆积 clearValidate
      await formProxy.resetData();
      expect(formProxy.getData()).toEqual({ taxRate: 13 });
      expect(
        pageManager.pendingOperations.value.purchase_form?.map(
          (op: { methodName: string }) => op.methodName,
        ),
      ).toEqual(['clearValidate']);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('Wave1B：findInstance 默认作用域回退查找具名表单内子组件；显式指定不匹配作用域仍返回 null', () => {
    const pageManager = createPageManager();
    const tableExposed = { clearSort: vi.fn(), resetState: vi.fn() };
    pageManager.addComponentInstance(
      'items_table',
      { exposed: tableExposed } as any,
      'orderForm',
    );

    // 默认作用域查找可命中具名表单内的已挂载实例
    expect(pageManager.findInstance('items_table')?.exposed?.clearSort).toBe(
      tableExposed.clearSort,
    );
    pageManager.find('items_table').clearSort();
    expect(tableExposed.clearSort).toHaveBeenCalledTimes(1);

    // 显式指定错误具名作用域时保持严格隔离
    expect(
      pageManager.findInstance('items_table', 'id', 'otherForm'),
    ).toBeNull();
  });

  it('Wave1B：壳实例(__isShellInstance)窗口期内，表单快路径与表格/setAttr排队均不被吞并', async () => {
    const pageManager = createPageManager();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      pageManager.setPageSchema({
        schemas: [
          {
            id: 'order_form',
            props: { name: 'orderForm' },
            type: 'form',
            children: [{ id: 'items_table', type: 'table' }],
          },
        ],
      });

      // 注册早期壳实例（模拟 AigenNode setup 阶段）
      pageManager.addComponentInstance('order_form', {
        __isShellInstance: true,
        exposed: { __isShellInstance: true, schema: { id: 'order_form' } },
      } as any);
      pageManager.addComponentInstance(
        'items_table',
        {
          __isShellInstance: true,
          exposed: { __isShellInstance: true, schema: { id: 'items_table' } },
        } as any,
        'orderForm',
      );

      // 壳实例态下对表单 replaceData / getData 走未挂载 store 快路径
      await pageManager
        .find('order_form')
        .replaceData({ customerName: '华为', orderNo: 'SO-202412999' });
      expect(pageManager.find('order_form').getData()).toEqual({
        customerName: '华为',
        orderNo: 'SO-202412999',
      });

      // 壳实例态下表格 clearSort / clearFilters / resetState / setAttr 均正常排队并回放
      await pageManager.find('items_table').clearSort();
      await pageManager.find('items_table').clearFilters(['status']);
      await pageManager.find('items_table').resetState();
      await pageManager.find('items_table').setAttr('loading', false);

      const replayed: string[] = [];
      pageManager.addComponentInstance(
        'items_table',
        {
          exposed: {
            clearFilters: () => replayed.push('clearFilters'),
            clearSort: () => replayed.push('clearSort'),
            resetState: () => replayed.push('resetState'),
            setAttr: () => replayed.push('setAttr'),
          },
        } as any,
        'orderForm',
      );
      expect(replayed).toEqual([
        'clearSort',
        'clearFilters',
        'resetState',
        'setAttr',
      ]);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('Wave1B：pendingOperations 全量写(resetData/replaceData)淘汰更早的陈旧表单写', () => {
    const pageManager = createPageManager();
    pageManager.enqueuePendingOperation('custom_comp', {
      args: [],
      methodName: 'resetData',
      timestamp: 1,
    });
    pageManager.enqueuePendingOperation('custom_comp', {
      args: [{ a: 1 }],
      methodName: 'setData',
      timestamp: 2,
    });
    pageManager.enqueuePendingOperation('custom_comp', {
      args: [{ b: 2 }],
      methodName: 'replaceData',
      timestamp: 3,
    });

    expect(
      pageManager.pendingOperations.value.custom_comp?.map(
        (op: { methodName: string }) => op.methodName,
      ),
    ).toEqual(['replaceData']);
  });

  it('Wave1B：setFormData 对嵌套数组/对象深拷贝（含首次建表与后续更新），不污染源 vars 记录', () => {
    const pageManager = createPageManager();
    const sourceRecord = {
      meta: { tag: 'vip' },
      orderNo: 'SO-1',
      items: [{ qty: 2, sku: 'A1' }],
    };

    // 首次建表深拷贝
    const formA = pageManager.setFormData(sourceRecord, 'orderForm');
    (formA.items as Array<{ qty: number }>).push({ qty: 5 });
    (formA.meta as { tag: string }).tag = 'changed';
    expect(sourceRecord.items).toHaveLength(1);
    expect(sourceRecord.meta.tag).toBe('vip');

    // 后续更新同样深拷贝
    const nextItems = [{ qty: 9, sku: 'B2' }];
    pageManager.replaceFormData(
      { orderNo: 'SO-2', items: nextItems },
      'orderForm',
    );
    (formA.items as Array<{ qty: number }>).splice(0);
    expect(nextItems).toHaveLength(1);
  });

  it('Wave1B：this.forms / this.deepClone、ActionExecutionEngine 作用域优先与 vars 访问器 forms 全面贯通', async () => {
    const pageManager = createPageManager();
    pageManager.setFormData({ orderNo: 'QUERY-001' }, 'queryForm');
    pageManager.setFormData({ orderNo: 'EDIT-999' }, 'orderForm');

    pageManager.setPageSchema({
      methods: {
        inspectForms: {
          type: 'JSFunction',
          value: `function inspectForms(argFromExpr) {
            const copy = this.deepClone([this.forms.queryForm.orderNo, this.forms.orderForm.orderNo]);
            return { argFromExpr, copy };
          }`,
        },
      },
      schemas: [
        {
          id: 'q_form',
          props: { name: 'queryForm' },
          type: 'form',
          children: [{ field: 'orderNo', id: 'q_no', type: 'input' }],
        },
        {
          id: 'e_form',
          props: { name: 'orderForm' },
          type: 'form',
          children: [{ field: 'orderNo', id: 'e_no', type: 'input' }],
        },
      ],
      vars: {
        combinedOrderNos: {
          accessor: {
            getter: {
              type: 'JSFunction',
              value:
                'function getter() { return (forms.queryForm?.orderNo || "") + "::" + (forms.orderForm?.orderNo || ""); }',
            },
          },
          defaultValue: '',
        },
      },
    });

    // vars getter 可通过 forms 读取跨表单字段
    expect(pageManager.getVar('combinedOrderNos')).toBe('QUERY-001::EDIT-999');

    // 在 queryForm 作用域内触发动作：formData.orderNo 优先命中 queryForm，而非被 orderForm 覆盖
    const res = await pageManager.doActions(
      [
        {
          args: JSON.stringify([
            {
              type: 'JSExpression',
              value: 'formData.orderNo + "|" + forms.orderForm.orderNo',
            },
          ]),
          condition: {
            logic: 'AND',
            items: [{ field: 'orderNo', operator: '==', value: 'QUERY-001' }],
          },
          methodName: 'inspectForms',
          type: 'custom',
        },
      ],
      'queryForm',
    );

    expect(res.success).toBe(true);
    expect(res.finalResult).toEqual({
      argFromExpr: 'QUERY-001|EDIT-999',
      copy: ['QUERY-001', 'EDIT-999'],
    });
  });

  it('Audit P0#4：cloneFormValue 递归保留嵌套 Date 与 dayjs 类实例原型链（日期范围数组不崩溃）', () => {
    class FakeDayjs {
      public readonly iso: string;
      constructor(iso: string) {
        this.iso = iso;
      }
      clone() {
        return new FakeDayjs(this.iso);
      }
      format() {
        return this.iso;
      }
    }

    const pageManager = createPageManager();
    const d1 = new FakeDayjs('2026-01-01');
    const d2 = new FakeDayjs('2026-01-31');
    const nativeDate = new Date('2026-02-01T00:00:00.000Z');
    const payload = {
      nested: { createdAt: nativeDate, range: [d1, d2] },
      range: [d1, d2],
    };

    const form = pageManager.setFormData(payload, 'dateForm');
    const range = form.range as FakeDayjs[];
    expect(range).not.toBe(payload.range);
    expect(range[0]).toBeInstanceOf(FakeDayjs);
    expect(range[0]).not.toBe(d1);
    expect(range[0].format()).toBe('2026-01-01');
    expect(range[1]).toBeInstanceOf(FakeDayjs);

    const nested = form.nested as { createdAt: Date; range: FakeDayjs[] };
    expect(nested.createdAt).toBeInstanceOf(Date);
    expect(nested.createdAt).not.toBe(nativeDate);
    expect(nested.createdAt.toISOString()).toBe('2026-02-01T00:00:00.000Z');
    expect(nested.range[0]).toBeInstanceOf(FakeDayjs);
  });

  it('Audit P1#4 & P2#6：切换无 methods 页面同步清空旧 funcs，且 formsProxy 拦截误写并发出警告', async () => {
    const pageManager = createPageManager();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      pageManager.setPageSchema({
        methods: {
          tryMutate: {
            type: 'JSFunction',
            value:
              'function tryMutate() { this.forms.orderForm = { x: 1 }; delete this.forms.orderForm; return "ok"; }',
          },
        },
        schemas: [{ id: 'root', type: 'page' }],
      });
      expect(typeof pageManager.funcs.value.tryMutate).toBe('function');

      await pageManager.doActions([
        { methodName: 'tryMutate', type: 'custom' },
      ]);
      expect(
        warnSpy.mock.calls.some((args) =>
          String(args[0]).includes('[Aigen:forms]'),
        ),
      ).toBe(true);

      // 切换至无 methods 的新页面：立即同步清空旧 funcs
      pageManager.setPageSchema({
        schemas: [{ id: 'root_next', type: 'page' }],
      });
      expect(pageManager.funcs.value.tryMutate).toBeUndefined();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('Audit P1#5：reactiveRuleEngine 支持 JSExpression computedValue 读取 forms/vars 并在条件反转时重算', () => {
    const pageManager = createPageManager();
    const qForm = pageManager.setFormData({ prefix: 'SO' }, 'queryForm');
    const eForm = pageManager.setFormData(
      { code: '', enabled: true },
      'editForm',
    );
    pageManager.setPageSchema({
      reactiveRules: [
        {
          condition: {
            logic: 'AND',
            items: [{ field: 'enabled', operator: '==', value: true }],
          },
          effects: {
            computedValue: {
              type: 'JSExpression',
              value:
                'formData.enabled ? (forms.queryForm?.prefix + "-" + vars.seq) : "DISABLED"',
            },
          },
          enabled: true,
          id: 'rule_js_expr_computed',
          scopeName: 'editForm',
          targetField: 'code',
        },
      ],
      schemas: [
        {
          id: 'qf',
          props: { name: 'queryForm' },
          type: 'form',
          children: [{ field: 'prefix', id: 'qf_prefix', type: 'input' }],
        },
        {
          id: 'ef',
          props: { name: 'editForm' },
          type: 'form',
          children: [
            { field: 'enabled', id: 'ef_enabled', type: 'switch' },
            { field: 'code', id: 'ef_code', type: 'input' },
          ],
        },
      ],
      vars: { seq: 42 },
    });

    expect(eForm.code).toBe('SO-42');
    // 条件反转：因 JSExpression 被识别为表达式而非静态常量，应重算 else 分支而非回滚成空串
    eForm.enabled = false;
    pageManager.reactiveEngine.evaluateAllRules();
    expect(eForm.code).toBe('DISABLED');
    expect(qForm.prefix).toBe('SO');
  });
});
