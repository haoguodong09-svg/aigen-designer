import { describe, expect, it, vi } from 'vitest';

import { FormulaEngine } from '../formula/formulaEngine';
import {
  createPropBindingScope,
  hasAnyExpressionBinding,
  isFormulaExpressionModel,
  isJSExpressionBinding,
  previewJSExpression,
  resolveBoundValue,
  resolveDeepBoundValue,
} from './bindingContext';

describe('bindingContext 统一表达式求值入口', () => {
  it('正确识别 JSExpression 与 __isExpression__ 双协议', () => {
    expect(
      isJSExpressionBinding({ type: 'JSExpression', value: 'vars.title' }),
    ).toBe(true);
    expect(isJSExpressionBinding({ type: 'JSExpression', value: 123 })).toBe(
      false,
    );
    expect(
      isFormulaExpressionModel({
        __isExpression__: true,
        content: '$vars.count + 1',
      }),
    ).toBe(true);
    expect(isFormulaExpressionModel({ content: '1+1' })).toBe(false);
  });

  it('jSExpression 求值支持 formData / vars / funcs / state 四个上下文形参', () => {
    const scope = createPropBindingScope({
      formData: { price: 10 },
      funcs: {
        double: (n: number) => n * 2,
      },
      state: { legacyFlag: true },
      vars: { greeting: 'hello', ratio: 3 },
    });

    expect(
      resolveBoundValue(
        { type: 'JSExpression', value: 'vars.greeting' },
        scope,
      ),
    ).toBe('hello');
    expect(
      resolveBoundValue(
        {
          type: 'JSExpression',
          value: 'funcs.double(formData.price) * vars.ratio',
        },
        scope,
      ),
    ).toBe(60);
    expect(
      resolveBoundValue(
        { type: 'JSExpression', value: 'state.legacyFlag' },
        scope,
      ),
    ).toBe(true);
  });

  it('jSExpression 支持 forms / $forms 跨表单作用域读取与预览', () => {
    const scope = createPropBindingScope({
      formData: { orderNo: 'EDIT-001' },
      forms: {
        orderForm: { orderNo: 'EDIT-001' },
        queryForm: { orderNo: 'QUERY-999' },
      },
    });

    expect(
      resolveBoundValue(
        {
          type: 'JSExpression',
          value: 'forms.queryForm.orderNo + "|" + $forms.orderForm.orderNo',
        },
        scope,
      ),
    ).toBe('QUERY-999|EDIT-001');

    expect(
      previewJSExpression('forms.queryForm.orderNo', {
        forms: { queryForm: { orderNo: 'PREVIEW-1' } },
      }),
    ).toEqual({ ok: true, value: 'PREVIEW-1' });
  });

  it('__isExpression__ 协议走 FormulaEngine 求值并支持注入自定义引擎', () => {
    const engine = new FormulaEngine();
    expect(
      resolveBoundValue(
        { __isExpression__: true, content: '$vars.a + $formData.b' },
        {
          formulaContext: { formData: { b: 5 }, vars: { a: 7 } },
          formulaEngine: engine,
        },
      ),
    ).toBe(12);

    const mockEngine = { calculate: vi.fn(() => 99) };
    expect(
      resolveBoundValue(
        { __isExpression__: true, content: '$vars.x' },
        {
          formulaContext: { vars: { x: 1 } },
          formulaEngine: mockEngine,
        },
      ),
    ).toBe(99);
    expect(mockEngine.calculate).toHaveBeenCalledWith('$vars.x', {
      vars: { x: 1 },
    });
  });

  it('常量原样返回，非法表达式 fail-safe 返回 undefined', () => {
    expect(resolveBoundValue('plain text')).toBe('plain text');
    expect(resolveBoundValue(42)).toBe(42);
    expect(
      resolveBoundValue({ type: 'JSExpression', value: '   ' }),
    ).toBeUndefined();
    expect(
      resolveBoundValue({ type: 'JSExpression', value: 'a..b(' }),
    ).toBeUndefined();
    expect(
      resolveBoundValue(
        { __isExpression__: true, content: '$vars.x' },
        {
          formulaEngine: {
            calculate: () => {
              throw new Error('boom');
            },
          },
        },
      ),
    ).toBeUndefined();
  });

  it('previewJSExpression 返回求值预览或错误信息', () => {
    const okRes = previewJSExpression('vars.name + "!"', {
      vars: { name: 'World' },
    });
    expect(okRes).toEqual({ ok: true, value: 'World!' });

    const errRes = previewJSExpression('unknownVar.foo', {});
    expect(errRes.ok).toBe(false);
    expect(errRes.error).toBeTruthy();
  });

  it('jSExpression 支持注入表格行作用域参数 row / record / rowIndex / text', () => {
    const scope = createPropBindingScope({
      record: { id: 101, name: '张三' },
      row: { id: 101, name: '张三' },
      rowIndex: 2,
      text: '张三',
    });

    expect(
      resolveBoundValue(
        { type: 'JSExpression', value: 'row.name + "#" + rowIndex' },
        scope,
      ),
    ).toBe('张三#2');
    expect(
      resolveBoundValue(
        { type: 'JSExpression', value: 'record.id === 101 && text === "张三"' },
        scope,
      ),
    ).toBe(true);
  });

  it('resolveDeepBoundValue 递归解析 descriptions.items 等嵌套 JSExpression 且保持写时复制与循环安全', () => {
    const scope = createPropBindingScope({
      vars: {
        detailData: {
          amount: 27_960,
          customer: '北京华创电子有限公司',
          orderNo: 'ORD-20240506-001',
        },
      },
    });
    const rawItems = [
      {
        label: '订单号',
        value: { type: 'JSExpression', value: 'vars.detailData.orderNo' },
      },
      {
        label: '订单金额',
        value: { type: 'JSExpression', value: '"¥" + vars.detailData.amount' },
      },
      { label: '静态备注', value: '无需修改' },
    ];
    expect(hasAnyExpressionBinding(rawItems)).toBe(true);
    const resolved = resolveDeepBoundValue(rawItems, scope) as typeof rawItems;
    expect(resolved[0].value).toBe('ORD-20240506-001');
    expect(resolved[1].value).toBe('¥27960');
    expect(resolved[2]).toBe(rawItems[2]); // 未含绑定的子对象保持原引用
    expect(rawItems[0].value).toEqual({
      type: 'JSExpression',
      value: 'vars.detailData.orderNo',
    }); // 不污染源 Schema

    // 无绑定子树直接返回原引用（零克隆开销）
    const plain = { a: 1, b: [{ c: 'ok' }] };
    expect(hasAnyExpressionBinding(plain)).toBe(false);
    expect(resolveDeepBoundValue(plain, scope)).toBe(plain);

    // 循环引用不栈溢出
    const cyclic: Record<string, unknown> = {
      label: { type: 'JSExpression', value: 'vars.detailData.customer' },
    };
    cyclic.self = cyclic;
    const resolvedCyclic = resolveDeepBoundValue(cyclic, scope) as Record<
      string,
      unknown
    >;
    expect(resolvedCyclic.label).toBe('北京华创电子有限公司');
  });

  it('round 8：非法表达式异常不再静默吞没，同一签名仅告警一次（去重防刷屏）', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const expr = {
        type: 'JSExpression' as const,
        value: 'filteredData.length',
      };
      expect(resolveBoundValue(expr, {})).toBeUndefined();
      expect(resolveBoundValue(expr, {})).toBeUndefined();
      const exprWarnings = warnSpy.mock.calls.filter((args) =>
        String(args[0]).includes('filteredData.length'),
      );
      expect(exprWarnings).toHaveLength(1);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
