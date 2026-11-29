import type { ComponentSchema, ReactiveRule } from '@aigen-designer/types';

import { describe, expect, it } from 'vitest';

import {
  buildEventCategories,
  doesRuleMatchNode,
  getBoundEventEntries,
} from './eventHelpers';

describe('eventHelpers 行为面板纯函数助手', () => {
  it('getBoundEventEntries 仅返回非空动作的事件，空事件不会错误触发开启开关', () => {
    const entries = getBoundEventEntries(
      {
        blur: [],
        change: [
          {
            args: '["tax", 100]',
            methodName: 'setVar',
            type: 'public',
          },
        ],
        click: [
          {
            enabled: false,
            methodName: 'submit',
            type: 'custom',
          },
        ],
      },
      [
        { description: '值变化时', type: 'change' },
        { description: '点击时', type: 'click' },
      ],
    );

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      enabled: true,
      label: '值变化时',
      type: 'change',
    });
    expect(entries[1]).toMatchObject({
      enabled: false,
      label: '点击时',
      type: 'click',
    });
    expect(getBoundEventEntries(undefined, [])).toEqual([]);
  });

  it('buildEventCategories 按组件事件 / 页面生命周期 / 组件生命周期正确分类', () => {
    const categories = buildEventCategories([
      { description: '点击按钮', type: 'click' },
    ]);
    expect(categories.map((item) => item.key)).toEqual([
      'component',
      'lifecycle_page',
      'lifecycle_component',
    ]);
    expect(categories[0].defaultExpanded).toBe(true);
    expect(categories[2].defaultExpanded).toBe(false);
  });

  it('doesRuleMatchNode 精准按当前节点过滤联动规则（支持条件引用与目标引用）', () => {
    const rule: ReactiveRule = {
      condition: {
        logic: 'AND',
        items: [{ field: 'customerType', operator: '==', value: 'company' }],
      },
      effects: { hidden: false },
      id: 'r1',
      targetField: 'taxNo_id',
    };

    const sourceNode: ComponentSchema = {
      field: 'customerType',
      id: 'cust_id',
      type: 'select',
    };
    const targetNode: ComponentSchema = {
      field: 'taxNo',
      id: 'taxNo_id',
      type: 'input',
    };
    const unrelatedNode: ComponentSchema = {
      field: 'remark',
      id: 'remark_id',
      type: 'input',
    };
    const pageRoot: ComponentSchema = {
      id: 'root',
      type: 'page',
    };

    expect(doesRuleMatchNode(rule, sourceNode)).toBe(true);
    expect(doesRuleMatchNode(rule, targetNode)).toBe(true);
    expect(doesRuleMatchNode(rule, unrelatedNode)).toBe(false);
    expect(doesRuleMatchNode(rule, pageRoot)).toBe(true);
  });
});
