import { describe, expect, it } from 'vitest';

import { findSchemaInfoById } from '../../';

describe('findSchemaInfoById 函数测试', () => {
  const schemas = [
    {
      id: 'root',
      label: '页面',
      props: {},
      type: 'page',
      children: [
        {
          label: '表单',
          type: 'form',
          props: {
            labelCol: {
              span: 5,
            },
            labelLayout: 'fixed',
            labelWidth: '100px',
            name: 'default',
            wrapperCol: {
              span: 19,
            },
          },
          children: [
            {
              label: '输入框',
              type: 'input',
              field: 'input_ttuyobv9',
              input: true,
              props: {
                placeholder: '请输入',
              },
              id: 'input_ttuyobv9',
            },
            {
              label: '数字输入框',
              type: 'number',
              field: 'number_m7ogpi26',
              input: true,
              props: {
                placeholder: '请输入',
                style: {
                  width: '100%',
                },
              },
              id: 'number_m7ogpi26',
            },
          ],
          id: 'form_oyvwbf00',
        },
      ],
    },
  ];

  it('应该返回正确info', () => {
    const inputSchema = {
      field: 'input_ttuyobv9',
      id: 'input_ttuyobv9',
      input: true,
      label: '输入框',
      props: {
        placeholder: '请输入',
      },
      type: 'input',
    };

    const listSchema = [
      {
        field: 'input_ttuyobv9',
        id: 'input_ttuyobv9',
        input: true,
        label: '输入框',
        props: {
          placeholder: '请输入',
        },
        type: 'input',
      },
      {
        field: 'number_m7ogpi26',
        id: 'number_m7ogpi26',
        input: true,
        label: '数字输入框',
        props: {
          placeholder: '请输入',
          style: {
            width: '100%',
          },
        },
        type: 'number',
      },
    ];

    const formSchema = {
      id: 'form_oyvwbf00',
      label: '表单',
      props: {
        labelCol: {
          span: 5,
        },
        labelLayout: 'fixed',
        labelWidth: '100px',
        name: 'default',
        wrapperCol: {
          span: 19,
        },
      },
      type: 'form',
      children: [
        {
          label: '输入框',
          type: 'input',
          field: 'input_ttuyobv9',
          input: true,
          props: {
            placeholder: '请输入',
          },
          id: 'input_ttuyobv9',
        },
        {
          label: '数字输入框',
          type: 'number',
          field: 'number_m7ogpi26',
          input: true,
          props: {
            placeholder: '请输入',
            style: {
              width: '100%',
            },
          },
          id: 'number_m7ogpi26',
        },
      ],
    };
    const { index, parentSchema, schema, list } = findSchemaInfoById(
      schemas,
      'input_ttuyobv9',
    );

    expect(schema).toEqual(inputSchema);
    expect(list).toEqual(listSchema);
    expect(index).toEqual(0);
    expect(parentSchema).toEqual(formSchema);
  });

  it('应该找不到指定 id 的 schema 信息并抛出异常', () => {
    const id = 'test_1';
    expect(() => findSchemaInfoById(schemas, id)).toThrow(
      `没有查询到id为${id}的节点`,
    );
  });

  it('叶子节点 children 为空数组且未找到时应抛出异常而不是返回垃圾数据', () => {
    const leafSchemas = [
      {
        id: 'root',
        type: 'page',
        children: [
          {
            id: 'form',
            type: 'form',
            children: [],
          },
        ],
      },
    ];

    expect(() => findSchemaInfoById(leafSchemas, 'missing_id')).toThrow(
      '没有查询到id为missing_id的节点',
    );
  });

  it('未找到时应抛错而不是返回 schema 为 undefined 的结果', () => {
    const notFound = () => findSchemaInfoById(schemas, 'non_existent');
    expect(notFound).toThrow();
  });

  it('slots 包含非数组值或原型链继承键时应安全跳过并继续查找深层表格节点', () => {
    const deepBtn = { id: 'deep_btn', type: 'button' };
    const slotWithProto = Object.assign(
      Object.create({ inheritedSlot: [{ id: 'ghost', type: 'button' }] }),
      {
        cell_action: [deepBtn],
        emptyNull: null,
        nonArrayFn: () => null,
        nonArrayText: 'invalid',
      },
    );
    const tree = [
      {
        id: 'root',
        type: 'page',
        children: [
          {
            id: 'table_1',
            slots: slotWithProto,
            type: 'table',
          },
        ],
      },
    ] as any;

    const info = findSchemaInfoById(tree, 'deep_btn');
    expect(info.schema).toBe(deepBtn);
    expect(info.parentSchema.id).toBe('table_1');
    expect(info.index).toBe(0);
    expect(() => findSchemaInfoById(tree, 'ghost')).toThrow(
      '没有查询到id为ghost的节点',
    );
  });
});
