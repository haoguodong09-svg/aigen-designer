import type { PageSchema } from '@aigen-designer/types';

import { describe, expect, it } from 'vitest';

import {
  buildSchemaPatchProposal,
  extractJsonPatchOps,
} from './schemaPatchEngine';

const baseSchema: PageSchema = {
  methods: {},
  schemas: [
    {
      id: 'root',
      label: '页面',
      props: {},
      type: 'page',
      children: [],
    },
  ],
};

describe('schemaPatchEngine', () => {
  it('提取 markdown 代码块中的 RFC 6902 Patch 并安全应用', () => {
    const raw = `\`\`\`json
[
  {
    "op": "add",
    "path": "/schemas/0/children/0",
    "value": { "id": "btn_1", "type": "button", "label": "提交", "props": {} }
  }
]
\`\`\``;
    const proposal = buildSchemaPatchProposal(baseSchema, raw);
    expect(proposal.diffSummary.addedOps).toBe(1);
    expect(proposal.nextSchema.schemas[0].children).toHaveLength(1);
    // 绝不污染原始 Schema
    expect(baseSchema.schemas[0].children).toHaveLength(0);
  });

  it('拦截原型污染路径并自动剥离废弃 script 字段', () => {
    expect(() =>
      extractJsonPatchOps(
        JSON.stringify([{ op: 'add', path: '/__proto__/polluted', value: 1 }]),
      ),
    ).toThrow('危险键名');

    const proposal = buildSchemaPatchProposal(
      baseSchema,
      JSON.stringify([{ op: 'add', path: '/script', value: 'old()' }]),
    );
    expect(proposal.warnings.length).toBeGreaterThan(0);
    expect('script' in proposal.nextSchema).toBe(false);
  });

  it('支持 RFC 6902 数组追加 "/-" 并自动补全缺失的 children 数组', () => {
    const emptyRoot: PageSchema = {
      schemas: [{ id: 'root', label: '页面', props: {}, type: 'page' }],
    };
    const raw = JSON.stringify([
      {
        op: 'add',
        path: '/schemas/0/children/-',
        value: { id: 'ipt_1', label: '姓名', props: {}, type: 'input' },
      },
      {
        op: 'add',
        path: '/vars/username',
        value: '',
      },
    ]);
    const proposal = buildSchemaPatchProposal(emptyRoot, raw);
    expect(proposal.nextSchema.schemas[0].children).toHaveLength(1);
    expect(proposal.nextSchema.schemas[0].children?.[0].id).toBe('ipt_1');
    expect(proposal.nextSchema.vars).toEqual({ username: '' });
    expect(emptyRoot.schemas[0].children).toBeUndefined();
  });

  it('自动展开 DeepSeek 生成的 form-item 嵌套结构并规整 button props.text 与 input field', () => {
    const raw = JSON.stringify([
      {
        op: 'add',
        path: '/schemas/0/children/0',
        value: {
          id: 'leave-form',
          label: '请假表单',
          props: { layout: 'vertical' },
          type: 'form',
          children: [],
        },
      },
      {
        op: 'add',
        path: '/schemas/0/children/0/children/0',
        value: {
          id: 'form-item-name',
          label: '姓名',
          props: { label: '姓名', prop: 'name', required: true },
          type: 'form-item',
          children: [],
        },
      },
      {
        op: 'add',
        path: '/schemas/0/children/0/children/0/children/-',
        value: {
          id: 'input-name',
          label: '姓名输入框',
          props: { allowClear: true, name: 'name', placeholder: '请输入姓名' },
          type: 'input',
          children: [],
        },
      },
      {
        op: 'add',
        path: '/schemas/0/children/0/children/1',
        value: {
          id: 'form-item-submit',
          label: '操作',
          props: { label: '', prop: 'submit' },
          type: 'form-item',
          children: [],
        },
      },
      {
        op: 'add',
        path: '/schemas/0/children/0/children/1/children/-',
        value: {
          id: 'btn-submit',
          label: '提交按钮',
          props: { htmlType: 'submit', text: '提交', type: 'primary' },
          type: 'button',
          children: [],
        },
      },
    ]);

    const proposal = buildSchemaPatchProposal(baseSchema, raw);
    const formChildren = proposal.nextSchema.schemas[0].children?.[0].children;
    expect(formChildren).toHaveLength(2);
    expect(formChildren?.[0].type).toBe('input');
    expect(formChildren?.[0].input).toBe(true);
    expect(formChildren?.[0].field).toBe('name');
    expect(formChildren?.[0].label).toBe('姓名');
    expect(formChildren?.[0].rules?.[0]?.required).toBe(true);
    expect(formChildren?.[1].type).toBe('button');
    expect(formChildren?.[1].label).toBe('提交');
    expect(formChildren?.[1].props?.text).toBeUndefined();
    expect(proposal.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it('自动将表单控件 props.rules 提升至顶层 rules 并为 form labelWidth 补全 labelLayout: fixed', () => {
    const step1 = buildSchemaPatchProposal(
      baseSchema,
      JSON.stringify([
        {
          op: 'add',
          path: '/schemas/0/children/-',
          value: {
            id: 'leave-form-card',
            label: '请假申请',
            props: { bordered: true },
            type: 'card',
            children: [
              {
                children: [
                  {
                    field: 'name',
                    id: 'name-input',
                    input: true,
                    label: '姓名',
                    props: { placeholder: '请输入姓名' },
                    type: 'input',
                  },
                ],
                id: 'leave-form',
                label: '请假申请表单',
                props: { labelWidth: 100, layout: 'horizontal' },
                type: 'form',
              },
            ],
          },
        },
      ]),
    );

    const formNode = step1.nextSchema.schemas[0].children?.[0].children?.[0];
    expect(formNode?.props?.labelLayout).toBe('fixed');

    const step2 = buildSchemaPatchProposal(
      step1.nextSchema,
      JSON.stringify([
        {
          op: 'replace',
          path: '/schemas/0/children/0/children/0/children/0',
          value: {
            field: 'name',
            id: 'name-input',
            input: true,
            label: '姓名',
            props: {
              allowClear: true,
              placeholder: '请输入姓名',
              rules: [
                { message: '请输入姓名', required: true, trigger: 'blur' },
              ],
            },
            type: 'input',
          },
        },
      ]),
    );

    const inputNode =
      step2.nextSchema.schemas[0].children?.[0].children?.[0].children?.[0];
    expect(inputNode?.rules).toEqual([
      { message: '请输入姓名', required: true, trigger: 'blur' },
    ]);
    expect(inputNode?.props?.rules).toBeUndefined();
    expect(
      step2.warnings.some((w) => w.includes('props.rules 提升至顶层 rules')),
    ).toBe(true);
  });

  it('单默认表单与「1默认+1具名」保持 default；仅多个缺省表单冲突时补齐 props.name，且规整弹窗双关闭与固定列表格默认值', () => {
    // 1. 单表单页面不强制写入 props.name（保持 default 兼容）
    const singleForm = buildSchemaPatchProposal(
      baseSchema,
      JSON.stringify([
        {
          op: 'add',
          path: '/schemas/0/children/-',
          value: {
            id: 'only_form',
            props: {},
            type: 'form',
            children: [],
          },
        },
      ]),
    );
    expect(
      singleForm.nextSchema.schemas[0].children?.[0].props?.name,
    ).toBeUndefined();

    // 1b. 「1 缺省表单 + 1 具名表单」不存在 default 作用域冲突，缺省表单必须保持 default
    const mixedForm = buildSchemaPatchProposal(
      baseSchema,
      JSON.stringify([
        {
          op: 'add',
          path: '/schemas/0/children/-',
          value: { id: 'main_form', props: {}, type: 'form', children: [] },
        },
        {
          op: 'add',
          path: '/schemas/0/children/-',
          value: {
            id: 'modal_form',
            props: { name: 'orderForm' },
            type: 'form',
            children: [],
          },
        },
      ]),
    );
    expect(
      mixedForm.nextSchema.schemas[0].children?.[0].props?.name,
    ).toBeUndefined();
    expect(mixedForm.nextSchema.schemas[0].children?.[1].props?.name).toBe(
      'orderForm',
    );

    // 2. 多个缺省表单发生 default 作用域冲突时自动补齐 props.name = node.id；同时规整 modal 与 fixed table
    const multiSchema = buildSchemaPatchProposal(
      baseSchema,
      JSON.stringify([
        {
          op: 'add',
          path: '/schemas/0/children/-',
          value: { id: 'query_form', props: {}, type: 'form', children: [] },
        },
        {
          op: 'add',
          path: '/schemas/0/children/-',
          value: { id: 'edit_form', props: {}, type: 'form', children: [] },
        },
        {
          op: 'add',
          path: '/schemas/0/children/-',
          value: {
            id: 'detail_modal',
            label: '订单详情',
            props: { cancelText: '关闭', okText: '关闭' },
            type: 'modal',
            children: [],
          },
        },
        {
          op: 'add',
          path: '/schemas/0/children/-',
          value: {
            id: 'explicit_hidden_modal',
            label: '显式隐藏取消弹窗',
            props: { cancelText: '关闭', hideCancel: true, okText: '关闭' },
            type: 'modal',
            children: [],
          },
        },
        {
          op: 'add',
          path: '/schemas/0/children/-',
          value: {
            id: 'orders_table',
            props: {
              columns: [
                {
                  dataIndex: 'orderNo',
                  fixed: 'left',
                  key: 'orderNo',
                  title: '订单号',
                },
                {
                  dataIndex: 'action',
                  fixed: 'right',
                  key: 'action',
                  title: '操作',
                },
              ],
              rowSelectionEnabled: true,
            },
            type: 'table',
          },
        },
      ]),
    );

    const children = multiSchema.nextSchema.schemas[0].children ?? [];
    expect(children[0].props?.name).toBe('query_form');
    expect(children[1].props?.name).toBe('edit_form');
    expect(children[2].props?.hideConfirm).toBe(true);
    // 已显式配置 hideCancel: true 时不应再自动写入 hideConfirm: true
    expect(children[3].props?.hideConfirm).toBeUndefined();
    expect(children[4].props?.columns?.[0]?.width).toBe(140);
    expect(children[4].props?.columns?.[1]?.width).toBe(160);
    expect(children[4].props?.scroll?.x).toBe('max-content');
    expect(children[4].props?.rowSelectionConfig).toMatchObject({
      columnWidth: 48,
      fixed: 'left',
    });
  });

  it('自动将字符串 props.style 规整为样式对象，且保留 JSExpression 动态样式绑定', () => {
    const proposal = buildSchemaPatchProposal(
      baseSchema,
      JSON.stringify([
        {
          op: 'add',
          path: '/schemas/0/children/-',
          value: {
            field: 'query_order_no',
            id: 'query_order_no',
            input: true,
            label: '订单编号',
            props: {
              style: 'width: 180px; margin-right: 8px',
            },
            type: 'input',
          },
        },
        {
          op: 'add',
          path: '/schemas/0/children/-',
          value: {
            id: 'dynamic_box',
            props: {
              style: {
                type: 'JSExpression',
                value: '{ width: vars.w }',
              },
            },
            type: 'card',
          },
        },
      ]),
    );

    const children = proposal.nextSchema.schemas[0].children ?? [];
    expect(children[0].props?.style).toEqual({
      marginRight: '8px',
      width: '180px',
    });
    expect(children[1].props?.style).toEqual({
      type: 'JSExpression',
      value: '{ width: vars.w }',
    });
  });

  it('同时支持 number/date/time 与 input-number/date-picker/time-picker 的表单属性提升规整', () => {
    const types = [
      'number',
      'date',
      'time',
      'input-number',
      'date-picker',
      'time-picker',
    ] as const;
    const ops = types.map((type, idx) => ({
      op: 'add' as const,
      path: '/schemas/0/children/-',
      value: {
        id: `field_${idx}`,
        props: {
          name: `f_${idx}`,
          rules: [{ message: '必填', required: true }],
        },
        type,
      },
    }));

    const proposal = buildSchemaPatchProposal(baseSchema, JSON.stringify(ops));
    const children = proposal.nextSchema.schemas[0].children ?? [];
    expect(children).toHaveLength(types.length);
    for (const [idx, node] of children.entries()) {
      expect(node.input).toBe(true);
      expect(node.field).toBe(`f_${idx}`);
      expect(node.rules).toEqual([{ message: '必填', required: true }]);
      expect(node.props?.rules).toBeUndefined();
    }
  });

  it('展开 form-item 包裹的 6 类数字/日期/时间控件并安全处理 JSExpression label', () => {
    const types = [
      'number',
      'date',
      'time',
      'input-number',
      'date-picker',
      'time-picker',
    ] as const;
    const ops = types.map((type, idx) => ({
      op: 'add' as const,
      path: '/schemas/0/children/-',
      value: {
        field: `wrapped_${idx}`,
        id: `fi_${idx}`,
        props: { label: `标签${idx}`, required: true },
        type: 'form-item',
        children: [
          {
            id: `inner_${idx}`,
            label: {
              type: 'JSExpression',
              value: `'动态_${idx}'`,
            },
            type,
          },
        ],
      },
    }));
    const proposal = buildSchemaPatchProposal(baseSchema, JSON.stringify(ops));
    const children = proposal.nextSchema.schemas[0].children ?? [];
    expect(children).toHaveLength(types.length);
    for (const [idx, node] of children.entries()) {
      expect(node.type).toBe(types[idx]);
      expect(node.input).toBe(true);
      expect(node.field).toBe(`wrapped_${idx}`);
      expect(node.rules).toEqual([{ message: '该项不能为空', required: true }]);
    }
  });
});
