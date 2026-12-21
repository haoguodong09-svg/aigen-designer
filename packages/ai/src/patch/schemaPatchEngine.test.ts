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
});
