import type { PageSchema } from '@aigen-designer/types';

import { describe, expect, it } from 'vitest';

import { verifyWorkspaceSchema } from './workspaceVerifier';

const noopConfig = () => undefined;

describe('verifyWorkspaceSchema', () => {
  it('检测 node.events 与方法体内幻觉 this.$form / this.$message API', () => {
    const schema = {
      methods: {
        calcLeaveDays: {
          type: 'JSFunction',
          value:
            "function calcLeaveDays() { const form = this.$form('leaveForm'); this.$message.warning('hi'); }",
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              events: {
                change: { type: 'action', value: 'calcLeaveDays' },
              },
              field: 'startTime',
              id: 'field_start_time',
              input: true,
              props: {
                showTime: true,
                type: 'datetime',
              },
              type: 'date',
            } as any,
          ],
        },
      ],
    } as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(warnings.some((w) => w.includes('this.$form'))).toBe(true);
    expect(warnings.some((w) => w.includes('this.$message'))).toBe(true);
    expect(warnings.some((w) => w.includes('无效的 events 字段'))).toBe(true);
    expect(warnings.some((w) => w.includes('props.type="datetime"'))).toBe(
      true,
    );
  });

  it('校验 node.on 的数组结构、合法动作 type 与 custom methodName 引用', () => {
    const schema = {
      methods: {
        validMethod: {
          type: 'JSFunction',
          value:
            "function validMethod() { return this.find('leave_form')?.getData(); }",
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'btn_bad_array',
              on: {
                click: { methodName: 'validMethod', type: 'custom' },
              },
              type: 'button',
            } as any,
            {
              id: 'btn_bad_type',
              on: {
                click: [{ type: 'action', value: 'validMethod' }],
              },
              type: 'button',
            } as any,
            {
              id: 'btn_missing_method',
              on: {
                click: [{ methodName: 'noSuchMethod', type: 'custom' }],
              },
              type: 'button',
            } as any,
            {
              id: 'leave_form',
              type: 'form',
            } as any,
            {
              id: 'btn_ok',
              on: {
                click: [{ methodName: 'validMethod', type: 'custom' }],
              },
              type: 'button',
            } as any,
          ],
        },
      ],
    } as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(
      warnings.some((w) => w.includes('btn_bad_array') && w.includes('数组')),
    ).toBe(true);
    expect(
      warnings.some(
        (w) => w.includes('btn_bad_type') && w.includes('无效动作 type'),
      ),
    ).toBe(true);
    expect(
      warnings.some(
        (w) => w.includes('btn_missing_method') && w.includes('noSuchMethod'),
      ),
    ).toBe(true);
    expect(warnings.some((w) => w.includes('btn_ok'))).toBe(false);
    expect(warnings.some((w) => w.includes('validMethod'))).toBe(false);
  });

  it('检测 methods 误用 this.state 读写 pageSchema.vars 及属性误用 {{ }} 插值', () => {
    const schema = {
      methods: {
        calcLeaveDuration: {
          type: 'JSFunction',
          value:
            'function calcLeaveDuration() { this.state.leaveDuration = 33; }',
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'duration_text',
              label: '请假时长',
              props: {
                text: '{{ state.leaveDuration }}',
              },
              type: 'text',
            } as any,
          ],
        },
      ],
      vars: {
        leaveDuration: 0,
      },
    } as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(
      warnings.some(
        (w) =>
          w.includes('calcLeaveDuration') &&
          w.includes('this.state') &&
          w.includes('leaveDuration'),
      ),
    ).toBe(true);
    expect(
      warnings.some(
        (w) =>
          w.includes('duration_text') &&
          w.includes('props.text') &&
          w.includes('JSExpression'),
      ),
    ).toBe(true);
  });

  it('检测 methods 中 this.find 误传 props.name 或不存在的节点 id', () => {
    const schema = {
      methods: {
        onSubmit: {
          type: 'JSFunction',
          value:
            'function onSubmit() { this.find("leave_form"); this.find("missing_id"); this.find("form_6n6o69"); }',
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'form_6n6o69',
              props: { name: 'leave_form' },
              type: 'form',
            },
          ],
        },
      ],
    } as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(
      warnings.some(
        (w) =>
          w.includes('this.find("leave_form")') &&
          w.includes('props.name') &&
          w.includes('form_6n6o69'),
      ),
    ).toBe(true);
    expect(
      warnings.some(
        (w) => w.includes('this.find("missing_id")') && w.includes('未匹配'),
      ),
    ).toBe(true);
    expect(
      warnings.some((w) => w.includes('this.find("form_6n6o69") 未匹配')),
    ).toBe(false);
  });

  it('检测 methods 中误在 this.findInstance(...) 上调用 .getData()/.validate()', () => {
    const schema = {
      methods: {
        onSubmit: {
          type: 'JSFunction',
          value:
            'function onSubmit() { const f = this.findInstance("leaveForm"); return this.findInstance("leaveForm").getData(); }',
        },
      },
      reactiveRules: [],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'leave_form',
              props: { name: 'leaveForm' },
              type: 'form',
            },
          ],
        },
      ],
    } as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(
      warnings.some(
        (w) =>
          w.includes('this.findInstance("leaveForm")') &&
          w.includes('leave_form'),
      ),
    ).toBe(true);
    expect(
      warnings.some(
        (w) => w.includes('findInstance') && w.includes('.getData()'),
      ),
    ).toBe(true);
  });

  it('检测 reactiveRules 非法结构及 this.find(id, "props.name") 参数颠倒', () => {
    const schema = {
      methods: {
        handleSubmit: {
          type: 'JSFunction',
          value:
            'function handleSubmit() { return this.find("customer_form", "props.name"); }',
        },
      },
      reactiveRules: [
        {
          condition: { field: 'customerType', operator: '==', value: '企业' },
          effects: [{ type: 'visible', value: true }],
          id: 'r_bad',
          targetField: 'taxNo',
        } as any,
      ],
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'customer_form',
              props: { name: 'customerForm' },
              type: 'form',
              children: [
                { field: 'taxNo', id: 'tax_no', input: true, type: 'input' },
              ],
            },
          ],
        },
      ],
    } as PageSchema;

    const warnings = verifyWorkspaceSchema(schema, noopConfig);
    expect(
      warnings.some(
        (w) => w.includes('r_bad') && w.includes('condition 格式非法'),
      ),
    ).toBe(true);
    expect(
      warnings.some((w) => w.includes('r_bad') && w.includes('普通对象')),
    ).toBe(true);
    expect(
      warnings.some(
        (w) =>
          w.includes('this.find("customer_form", "props.name")') &&
          w.includes('节点 id'),
      ),
    ).toBe(true);
  });
});
