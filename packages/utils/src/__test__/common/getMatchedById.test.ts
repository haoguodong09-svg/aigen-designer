import { describe, expect, it } from 'vitest';

import { getMatchedById } from '../../';

// 示例数据
const schemas = [
  {
    id: 'root',
    label: '页面',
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

// 测试用例
describe('getMatchedById', () => {
  it('应该找到正确的节点路径', () => {
    const idToFind = 'number_m7ogpi26';
    const result = getMatchedById(schemas, idToFind);

    expect(result).toHaveLength(3); // 路径长度应为 3
    expect(result[0].id).toBe('root');
    expect(result[1].id).toBe('form_oyvwbf00');
    expect(result[2].id).toBe('number_m7ogpi26');
  });

  it('应该返回空数组当节点不存在时', () => {
    const idToFind = 'non_existent_id';
    const result = getMatchedById(schemas, idToFind);

    expect(result).toHaveLength(0);
  });

  it('多插槽容器（如表格含多个列插槽/title/footer）命中前序插槽时不应继续追加后续插槽节点', () => {
    const multiSlotSchemas = [
      {
        id: 'root',
        type: 'page',
        children: [
          {
            id: 'card_1',
            type: 'card',
            children: [
              {
                id: 'table_1',
                type: 'table',
                slots: {
                  cell_s1: [
                    {
                      id: 'nested_card',
                      type: 'card',
                      children: [
                        {
                          id: 'inner_table',
                          type: 'table',
                          slots: {
                            cell_inner_1: [
                              { id: 'inner_btn_1', type: 'button' },
                            ],
                            cell_inner_2: [
                              { id: 'inner_btn_2', type: 'button' },
                            ],
                            footer: [
                              { id: 'inner_footer_btn', type: 'button' },
                            ],
                          },
                        },
                      ],
                    },
                  ],
                  cell_s2: [{ id: 'btn_s2', type: 'button' }],
                  footer: [{ id: 'btn_footer', type: 'button' }],
                  invalidSlot: null as any,
                  title: [{ id: 'btn_title', type: 'button' }],
                },
              },
            ],
          },
        ],
      },
      {
        id: 'root_2',
        type: 'page',
        children: [{ id: 'other_root_child', type: 'button' }],
      },
    ];

    const innerResult = getMatchedById(multiSlotSchemas, 'inner_btn_1');
    expect(innerResult.map((item) => item.id)).toEqual([
      'root',
      'card_1',
      'table_1',
      'nested_card',
      'inner_table',
      'inner_btn_1',
    ]);

    const outerResult = getMatchedById(multiSlotSchemas, 'btn_s2');
    expect(outerResult.map((item) => item.id)).toEqual([
      'root',
      'card_1',
      'table_1',
      'btn_s2',
    ]);
  });
});
