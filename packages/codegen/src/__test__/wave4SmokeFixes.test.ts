import type { PageSchema } from '@aigen-designer/types';

import { describe, expect, it } from 'vitest';

import { generatePageSfc } from '../generate';
import { validateVueSfc } from '../validator/sfcValidator';

describe('Wave 4 real-Chromium smoke regressions', () => {
  it('R-03: Antd read-only modal footer calls 0-arg @cancel method without $event (avoids TS2554)', async () => {
    const schema: PageSchema = {
      methods: {
        handleCancel: {
          type: 'JSFunction',
          value: 'function handleCancel() { this.vars.count += 1; }',
        },
        handleCancelWithArg: {
          type: 'JSFunction',
          value:
            'function handleCancelWithArg(ev) { this.vars.lastEv = Boolean(ev); }',
        },
      },
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'm_zero',
              label: '详情弹窗',
              on: {
                cancel: [{ methodName: 'handleCancel', type: 'custom' }],
              },
              props: { cancelText: '关闭', hideConfirm: true },
              type: 'modal',
            },
            {
              id: 'm_arg',
              label: '带参弹窗',
              on: {
                cancel: [{ methodName: 'handleCancelWithArg', type: 'custom' }],
              },
              props: { cancelText: '关闭', hideConfirm: true },
              type: 'modal',
            },
          ],
        },
      ],
      vars: { count: 0, lastEv: false },
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'antd',
    });
    expect(res.diagnostics.filter((d) => d.level === 'error')).toEqual([]);
    expect(res.sfcContent).toContain('handleCancel();');
    expect(res.sfcContent).not.toContain('handleCancel($event)');
    expect(res.sfcContent).toContain('handleCancelWithArg($event)');
    expect(validateVueSfc(res.sfcContent, 'R03.vue').errors).toEqual([]);
  });

  it('R-04: compiles table sorter.compare JSFunction into real JS functions (Antd & EP)', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'tbl',
              props: {
                columns: [
                  {
                    dataIndex: 'amount',
                    key: 'amount',
                    sorter: {
                      compare: {
                        type: 'JSFunction',
                        value: 'function(a, b) { return a.amount - b.amount; }',
                      },
                      multiple: 2,
                    },
                    title: '金额',
                  },
                  {
                    dataIndex: 'bad',
                    key: 'bad',
                    sorter: {
                      compare: {
                        type: 'JSFunction',
                        value: 'function(a, b) { /* unclosed',
                      },
                    },
                    title: '非法排序',
                  },
                ],
                dataSource: [],
              },
              type: 'table',
            },
          ],
        },
      ],
    };

    const antdRes = await generatePageSfc(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'antd',
    });
    expect(antdRes.sfcContent).toContain(
      'compare: function(a, b) { return a.amount - b.amount; }, multiple: 2',
    );
    expect(antdRes.sfcContent).not.toContain("type: 'JSFunction'");
    expect(
      antdRes.diagnostics.some((d) => d.code === 'INVALID_TABLE_SORTER'),
    ).toBe(true);

    const epRes = await generatePageSfc(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'element-plus',
    });
    expect(epRes.sfcContent).toContain(':sort-method="amountSort"');
    expect(epRes.sfcContent).toContain(
      'const amountSort: (a: any, b: any) => number = function(a, b) { return a.amount - b.amount; };',
    );
    expect(
      epRes.diagnostics.some((d) => d.code === 'INVALID_TABLE_SORTER'),
    ).toBe(true);
  });

  it('R-10 & R-06: text dynamic color/fontSize/fontWeight and div CSS props avoid [object Object] and bogus DOM attrs', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'box',
              props: {
                display: 'flex',
                justifyContent: 'flex-end',
                marginTop: 16,
                unknownThing: 'foo',
              },
              type: 'div',
              children: [
                {
                  id: 'txt',
                  props: {
                    color: {
                      type: 'JSExpression',
                      value: "vars.urgent ? '#f56c6c' : '#909399'",
                    },
                    fontSize: {
                      type: 'JSExpression',
                      value: "'13px'",
                    },
                    fontWeight: 600,
                    text: '加急',
                  },
                  type: 'text',
                },
                {
                  id: 'txt_bad',
                  props: {
                    color: { foo: 'bar' },
                    text: '异常对象色值',
                  },
                  type: 'text',
                },
              ],
            },
          ],
        },
      ],
      vars: { urgent: true },
    };

    const res = await generatePageSfc(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'element-plus',
    });
    expect(res.sfcContent).not.toContain('[object Object]');
    expect(res.sfcContent).toContain('display: flex');
    expect(res.sfcContent).toContain('justify-content: flex-end');
    expect(res.sfcContent).toContain('margin-top: 16px');
    expect(res.sfcContent).not.toContain('unknown-thing="foo"');
    expect(
      res.diagnostics.some(
        (d) => d.code === 'UNKNOWN_BUILTIN_PROP' && d.nodeId === 'box',
      ),
    ).toBe(true);
    expect(res.sfcContent).toContain(
      ":style=\"{ color: vars.urgent ? '#f56c6c' : '#909399', fontSize: '13px' }\"",
    );
    expect(res.sfcContent).toContain('font-weight: 600');
  });
});
