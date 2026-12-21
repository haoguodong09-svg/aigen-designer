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
});
