import jsep from 'jsep';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FormulaEngine } from '../../';

// 统计 jsep 解析调用次数，验证 AST 缓存生效
vi.mock('jsep', async (importOriginal) => {
  const actual = await importOriginal<typeof import('jsep')>();
  // jsep 通过 export = 导出，ESM 互操作下 default 指向函数本身
  const jsepImpl =
    (actual as unknown as { default: typeof jsep }).default ?? actual;
  return {
    ...actual,
    default: vi.fn(jsepImpl),
  };
});

describe('FormulaEngine', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('应正确计算基础表达式', () => {
    const engine = new FormulaEngine({ formData: { price: 5, qty: 2 } });
    expect(engine.calculate('$formData.qty * $formData.price')).toBe(10);
    expect(engine.calculate('SUM(1, 2, 3)')).toBe(6);
    expect(engine.calculate('1 + 2 * 3')).toBe(7);
  });

  it('运行时上下文应覆盖构造时的上下文', () => {
    const engine = new FormulaEngine({ formData: { qty: 2 } });
    expect(engine.calculate('$formData.qty', { formData: { qty: 10 } })).toBe(
      10,
    );
  });

  it('非法表达式应返回 null 而不是抛错', () => {
    const engine = new FormulaEngine();
    expect(engine.calculate('1 +')).toBeNull();
    expect(engine.calculate('')).toBeNull();
  });

  it('相同表达式第二次 calculate 不应再次触发 jsep 解析（AST 缓存）', () => {
    const engine = new FormulaEngine({ formData: { qty: 3 } });
    const expr = 'SUM(1, 2) + $formData.qty * 2';

    expect(engine.calculate(expr, { formData: { qty: 5 } })).toBe(13);
    expect(engine.calculate(expr, { formData: { qty: 7 } })).toBe(17);
    // 相同表达式两次计算只解析一次
    expect(jsep).toHaveBeenCalledTimes(1);
  });

  it('不同的表达式应分别解析', () => {
    const engine = new FormulaEngine();
    engine.calculate('1 + 1');
    engine.calculate('2 + 2');
    expect(jsep).toHaveBeenCalledTimes(2);
  });

  it('逻辑运算符 && 应正确计算（jsep 输出为 BinaryExpression）', () => {
    const engine = new FormulaEngine({ formData: { a: 3, b: 5 } });
    expect(engine.calculate('$formData.a > 0 && $formData.b > 0')).toBe(true);
    expect(engine.calculate('$formData.a > 10 && $formData.b > 0')).toBe(false);
  });

  it('逻辑运算符 || 应正确计算（jsep 输出为 BinaryExpression）', () => {
    const engine = new FormulaEngine({ formData: { a: 3, b: 5 } });
    expect(engine.calculate('$formData.a > 10 || $formData.b > 0')).toBe(true);
    expect(engine.calculate('$formData.a > 10 || $formData.b > 10')).toBe(
      false,
    );
  });

  it('混合优先级 &&/|| 与比较运算应正确计算', () => {
    const engine = new FormulaEngine({ formData: { a: 3, b: 5 } });
    expect(
      engine.calculate(
        '$formData.a > 0 && $formData.b > 10 || $formData.a > 0',
      ),
    ).toBe(true);
    expect(
      engine.calculate(
        '$formData.a > 10 || $formData.b > 10 && $formData.a > 0',
      ),
    ).toBe(false);
  });

  it('一元运算符 ! 应正确取反', () => {
    const engine = new FormulaEngine({ formData: { a: 0, b: 2 } });
    expect(engine.calculate('!$formData.a')).toBe(true);
    expect(engine.calculate('!$formData.b')).toBe(false);
    expect(engine.calculate('-$formData.b')).toBe(-2);
  });

  it('管道上下文 $prev 应参与运算', () => {
    const engine = new FormulaEngine();
    expect(engine.calculate('$prev + 10', { prev: 10 })).toBe(20);
    // 未提供 prev 时归 null，参与 + 运算归 0
    expect(engine.calculate('$prev + 10')).toBe(10);
    expect(engine.calculate('$prev.done', { prev: { done: true } })).toBe(true);
  });

  it('管道上下文 $steps 应按动作 id 取值', () => {
    const engine = new FormulaEngine();
    expect(engine.calculate('$steps.step1', { steps: { step1: 7 } })).toBe(7);
    expect(engine.calculate('$steps.a.v', { steps: { a: { v: 'ok' } } })).toBe(
      'ok',
    );
  });

  it('裸 $formData 应返回上下文对象本身', () => {
    const engine = new FormulaEngine();
    const formData = { a: 1, b: 2 };
    expect(engine.calculate('$formData', { formData })).toEqual(formData);
  });

  it('$formData 多级路径应正确取值', () => {
    const engine = new FormulaEngine();
    expect(
      engine.calculate('$formData.user.address.city', {
        formData: { user: { address: { city: '杭州' } } },
      }),
    ).toBe('杭州');
  });

  it('未知裸标识符应返回 0', () => {
    const engine = new FormulaEngine();
    expect(engine.calculate('unknownVar + 1')).toBe(1);
  });

  it('应支持动态下标、白名单方法链、$forms 根变量、null 中间值返回 undefined 与原型链拦截 (P1-06)', () => {
    const engine = new FormulaEngine({
      forms: { orderForm: { total: 88 } },
    });

    expect(
      engine.calculate('$formData.items[$vars.idx].price', {
        formData: { items: [{ price: 10 }, { price: 25 }] },
        vars: { idx: 1 },
      }),
    ).toBe(25);

    expect(
      engine.calculate('$formData.items.slice(0, 1)[0].price', {
        formData: { items: [{ price: 42 }, { price: 99 }] },
      }),
    ).toBe(42);

    expect(
      engine.calculate('$formData.name.trim().toUpperCase()', {
        formData: { name: '  aigen  ' },
      }),
    ).toBe('AIGEN');

    expect(
      engine.calculate('$formData.user.name', {
        formData: { user: null },
      }),
    ).toBeUndefined();

    expect(engine.calculate('$forms.orderForm.total')).toBe(88);
    expect(
      engine.calculate('$forms.extra.count', {
        forms: { extra: { count: 7 } },
      }),
    ).toBe(7);

    expect(engine.calculate('unknownObj.foo')).toBeUndefined();
    expect(engine.calculate('$formData.__proto__.polluted')).toBeUndefined();
    expect(engine.calculate('$formData.constructor.name')).toBeUndefined();
    expect(
      engine.calculate('$formData.items.slice(0, 1)[0].constructor.name', {
        formData: { items: [{ a: 1 }] },
      }),
    ).toBeUndefined();
    expect(
      engine.calculate('$formData.x.constructor("return 1")()', {
        formData: { x: 1 },
      }),
    ).toBeUndefined();
    expect(
      engine.calculate('$formData.items["slice"](0, 1)', {
        formData: { items: [1, 2] },
      }),
    ).toBeUndefined();
    expect(
      engine.calculate('$formData[$vars.k]', {
        formData: { a: 1 },
        vars: { k: '__proto__' },
      }),
    ).toBeUndefined();
    expect(
      engine.calculate('$formData[$vars.k]', {
        formData: { a: 1 },
        vars: { k: Object.create(null) },
      }),
    ).toBeUndefined();
    const shadowed: any = [10, 20];
    shadowed.slice = () => 'pwn';
    expect(
      engine.calculate('$formData.items.slice(0, 1)[0]', {
        formData: { items: shadowed },
      }),
    ).toBe(10);
  });
});
