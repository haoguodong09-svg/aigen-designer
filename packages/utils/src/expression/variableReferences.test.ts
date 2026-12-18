import type { PageSchema } from '@aigen-designer/types';

import { describe, expect, it } from 'vitest';

import {
  countAllVariableRefs,
  countVariableRefs,
  matchVariableUsage,
} from './variableReferences';

function buildPageSchema(partials: Partial<PageSchema>): PageSchema {
  return { schemas: [], vars: {}, ...partials };
}

describe('variableReferences 变量引用统计', () => {
  it('matchVariableUsage 命中 vars 与 $vars 两种引用形式', () => {
    expect(
      matchVariableUsage('vars.unitPriceCents * 1', 'unitPriceCents'),
    ).toBe(true);
    expect(matchVariableUsage('$vars.orderSummary', 'orderSummary')).toBe(true);
    expect(
      matchVariableUsage('SUM($vars.diskUnitPriceCents)', 'diskUnitPriceCents'),
    ).toBe(true);
  });

  it('同名前缀不误匹配', () => {
    expect(matchVariableUsage('vars.priceTotal + 1', 'price')).toBe(false);
    expect(matchVariableUsage('$vars.priceX', 'price')).toBe(false);
    expect(matchVariableUsage('vars.price', 'priceTotal')).toBe(false);
  });

  it('成员访问等非全局上下文不误匹配', () => {
    expect(matchVariableUsage('ctx.vars.price', 'price')).toBe(false);
    expect(matchVariableUsage('formData.vars.price', 'price')).toBe(false);
  });

  it('无引用返回 0，无变量返回空对象', () => {
    expect(countVariableRefs(buildPageSchema({ schemas: [] }), 'price')).toBe(
      0,
    );
    expect(countAllVariableRefs(buildPageSchema({ schemas: [] }))).toEqual({});
  });

  it('统计节点 props / show / 事件动作中的引用', () => {
    const pageSchema = buildPageSchema({
      schemas: [
        {
          on: {
            click: [
              {
                args: 'vars.price + vars.count',
                methodName: 'setValue',
                type: 'component',
              },
            ],
          },
          props: {
            disabled: { type: 'JSExpression', value: 'vars.price > 100' },
            text: '静态文本不算',
          },
          show: { type: 'JSExpression', value: 'vars.price > 0' },
          type: 'Button',
        },
      ],
      vars: { count: 1, price: 0 },
    });

    const counts = countAllVariableRefs(pageSchema);
    // args 是纯字符串参数，不在表达式协议内，不计入
    expect(counts.price).toBe(2);
    expect(counts.count).toBe(0);
  });

  it('统计动作条件与参数中的表达式结构', () => {
    const pageSchema = buildPageSchema({
      schemas: [
        {
          on: {
            click: [
              {
                condition: {
                  logic: 'AND',
                  items: [
                    {
                      field: 'total',
                      operator: '>',
                      value: { __isExpression__: true, content: '$vars.count' },
                    },
                  ],
                },
                methodName: 'alert',
                params: {
                  message: { type: 'JSExpression', value: 'vars.count + 1' },
                },
                type: 'custom',
              } as never,
            ],
          },
          type: 'Button',
        },
      ],
      vars: { count: 1 },
    });

    expect(countVariableRefs(pageSchema, 'count')).toBe(2);
  });

  it('统计联动规则公式与页面 methods 中的引用', () => {
    const pageSchema = buildPageSchema({
      methods: {
        refresh: {
          type: 'JSFunction',
          value: 'function refresh() { return vars.orderSubmitted; }',
        },
      },
      reactiveRules: [
        {
          effects: {
            hidden: { __isExpression__: true, content: '$vars.orderSubmitted' },
          },
          id: 'rule-1',
          targetField: 'field-a',
        },
      ],
      schemas: [],
      vars: { orderSubmitted: false, unrelated: 1 },
    });

    const counts = countAllVariableRefs(pageSchema);
    expect(counts.orderSubmitted).toBe(2);
    expect(counts.unrelated).toBe(0);
  });

  it('统计其它变量初值与访问器中的引用，且自引用不计入', () => {
    const pageSchema = buildPageSchema({
      schemas: [],
      vars: {
        a: { type: 'JSExpression', value: 'vars.b + 1' },
        b: {
          accessor: {
            getter: {
              type: 'JSFunction',
              value: 'function getter() { return vars.b * 2 + vars.c; }',
            },
          },
          defaultValue: 0,
        },
        c: 3,
      },
    });

    const counts = countAllVariableRefs(pageSchema);
    // a 引用 b；b 的 getter 引用 c（自引用 b 不计）
    expect(counts.b).toBe(1);
    expect(counts.c).toBe(1);
    expect(counts.a).toBe(0);
  });

  it('插槽与嵌套 children 中的引用被覆盖', () => {
    const pageSchema = buildPageSchema({
      schemas: [
        {
          slots: {
            default: [
              {
                type: 'Card',
                children: [
                  {
                    props: {
                      value: { type: 'JSExpression', value: 'vars.deep' },
                    },
                    type: 'Input',
                  },
                ],
              },
            ],
          },
          type: 'Form',
        },
      ],
      vars: { deep: 1 },
    });

    expect(countVariableRefs(pageSchema, 'deep')).toBe(1);
  });

  it('下划线开头的变量名正确匹配', () => {
    const pageSchema = buildPageSchema({
      schemas: [
        {
          props: {
            v: { type: 'JSExpression', value: 'vars._private + vars._p' },
          },
          type: 'Input',
        },
      ],
      vars: { _p: 1, _private: 2 },
    });

    const counts = countAllVariableRefs(pageSchema);
    expect(counts._p).toBe(1);
    expect(counts._private).toBe(1);
  });
});
