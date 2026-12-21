import { describe, expect, it } from 'vitest';

import {
  findSchemaLine,
  formatPageSchema,
  parsePageSchemaDraft,
} from './schemaCodec';

const validSchema = {
  canvas: { mode: 'desktop' },
  css: 'body { background: #fff; }',
  reactiveRules: [
    {
      effects: { hidden: false },
      id: 'rule_1',
      targetField: 'name',
    },
  ],
  schemas: [
    {
      id: 'root',
      type: 'page',
      children: [
        {
          children: [
            {
              id: 'input_name',
              props: { placeholder: '请输入' },
              type: 'input',
            },
          ],
          id: 'col_1',
          type: 'col',
        },
      ],
    },
  ],
  script: 'const { defineExpose } = aigen;',
  vars: { count: 1 },
};

describe('parsePageSchemaDraft', () => {
  it('接受完整的 PageSchema 并保留页面级字段', () => {
    const result = parsePageSchemaDraft(JSON.stringify(validSchema));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.schema.css).toBe(validSchema.css);
      expect(result.schema.vars).toEqual(validSchema.vars);
      expect(result.schema.reactiveRules).toHaveLength(1);
      expect(result.schema.schemas[0].children?.[0].id).toBe('col_1');
    }
  });

  it('拒绝非法 JSON 并返回解析错误', () => {
    const result = parsePageSchemaDraft('{ invalid');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('JSON 格式错误');
  });

  it('拒绝非对象根节点', () => {
    const result = parsePageSchemaDraft('[]');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('必须是对象');
  });

  it('拒绝单个组件节点 Schema 并提示需要完整 PageSchema', () => {
    const result = parsePageSchemaDraft(
      JSON.stringify({ id: 'root', type: 'form', children: [] }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('单个组件节点 Schema');
  });

  it('拒绝缺少 schemas 的对象', () => {
    const result = parsePageSchemaDraft(JSON.stringify({ vars: {} }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('缺少 schemas 数组');
  });

  it('拒绝空 schemas 数组', () => {
    const result = parsePageSchemaDraft(JSON.stringify({ schemas: [] }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('非空数组');
  });

  it('拒绝缺少 type 的深层节点并给出路径', () => {
    const result = parsePageSchemaDraft(
      JSON.stringify({
        schemas: [
          {
            id: 'root',
            type: 'page',
            children: [{ id: 'child_1', type: '' }],
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('schemas[0].children[0]');
      expect(result.error).toContain('type');
    }
  });

  it('拒绝缺少 id 的节点', () => {
    const result = parsePageSchemaDraft(
      JSON.stringify({ schemas: [{ type: 'page' }] }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('缺少有效的 id');
  });

  it('拒绝重复的节点 id', () => {
    const result = parsePageSchemaDraft(
      JSON.stringify({
        schemas: [
          {
            id: 'dup',
            type: 'page',
            children: [{ id: 'dup', type: 'input' }],
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('重复');
  });

  it('拒绝非数组 children', () => {
    const result = parsePageSchemaDraft(
      JSON.stringify({
        schemas: [{ id: 'root', type: 'page', children: {} }],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('children 必须是数组');
  });

  it('容忍 UTF-8 BOM 的 JSON 文件内容', () => {
    const result = parsePageSchemaDraft(`\uFEFF${JSON.stringify(validSchema)}`);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.schema.schemas[0].id).toBe('root');
  });

  it('拒绝非法的页面级字段类型，避免写入后运行时崩溃', () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ css: 123, schemas: validSchema.schemas }, 'css 必须是字符串'],
      [{ schemas: validSchema.schemas, vars: [] }, 'vars 必须是对象'],
      [{ methods: [], schemas: validSchema.schemas }, 'methods 必须是对象'],
      [
        {
          methods: { fn: { type: 'JSFunction', value: 123 } },
          schemas: validSchema.schemas,
        },
        'methods.fn.value 必须是字符串',
      ],
      [
        {
          methods: { fn: { type: 'JSExpression', value: 'fn()' } },
          schemas: validSchema.schemas,
        },
        "methods.fn.type 必须是 'JSFunction'",
      ],
      [
        { reactiveRules: {}, schemas: validSchema.schemas },
        'reactiveRules 必须是数组',
      ],
      [
        { reactiveRules: [null], schemas: validSchema.schemas },
        'reactiveRules[0] 必须是规则对象',
      ],
      [
        {
          reactiveRules: [{ effects: {}, targetField: 'name' }],
          schemas: validSchema.schemas,
        },
        'reactiveRules[0] 缺少有效的 id',
      ],
      [
        {
          reactiveRules: [{ effects: {}, id: 'rule_1' }],
          schemas: validSchema.schemas,
        },
        'targetField 必须是字符串',
      ],
      [
        {
          reactiveRules: [{ id: 'rule_1', targetField: 'name' }],
          schemas: validSchema.schemas,
        },
        'effects 必须是对象',
      ],
      [
        {
          reactiveRules: [
            { effects: {}, elseEffects: [], id: 'rule_1', targetField: 'name' },
          ],
          schemas: validSchema.schemas,
        },
        'elseEffects 必须是对象',
      ],
      [
        { canvas: 'desktop', schemas: validSchema.schemas },
        'canvas 必须是对象',
      ],
      [
        { canvas: { mode: 'watch' }, schemas: validSchema.schemas },
        'canvas.mode 必须是',
      ],
    ];

    for (const [draft, expected] of cases) {
      const result = parsePageSchemaDraft(JSON.stringify(draft));
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toContain(expected);
    }
  });

  it('拒绝错误的节点 props/on/rules/links 结构', () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ props: 'text' }, 'props 必须是对象'],
      [{ on: [] }, 'on 必须是事件绑定对象'],
      [{ rules: {} }, 'rules 必须是数组'],
      [{ links: {} }, 'links 必须是数组'],
    ];

    for (const [badNode, expected] of cases) {
      const result = parsePageSchemaDraft(
        JSON.stringify({
          schemas: [{ id: 'root', type: 'page', ...badNode }],
        }),
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toContain(expected);
    }
  });

  it('递归校验 slots 内节点的 type 与 id', () => {
    const result = parsePageSchemaDraft(
      JSON.stringify({
        schemas: [
          {
            id: 'root',
            slots: {
              default: [{ id: 'slot_1' }],
            },
            type: 'page',
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('schemas[0].slots.default[0]');
      expect(result.error).toContain('type');
    }
  });
});

describe('formatPageSchema / findSchemaLine', () => {
  it('按 2 空格格式化 Schema', () => {
    const formatted = formatPageSchema({ schemas: [] });
    expect(formatted).toBe('{\n  "schemas": []\n}');
  });

  it('按节点 id 查找所在行号', () => {
    const formatted = formatPageSchema(validSchema);
    const line = findSchemaLine(formatted, 'input_name');
    expect(line).toBeGreaterThan(0);
    expect(formatted.split('\n')[(line ?? 1) - 1]).toContain(
      '"id": "input_name"',
    );
  });

  it('节点 id 不存在时返回 null', () => {
    expect(findSchemaLine(formatPageSchema(validSchema), 'missing')).toBeNull();
  });

  it('props 中存在同名 id 且顺序靠前时仍定位到组件节点自身的 id 行', () => {
    const formatted = formatPageSchema({
      schemas: [
        // 故意让 props 排在 id 前面，验证不会误匹配 props 中的同名 id

        {
          id: 'root',
          props: { id: 'root', type: 'text' },
          type: 'page',
        },
      ],
    });
    const lines = formatted.split('\n');
    const propsIdLine = lines.indexOf('        "id": "root",');
    const nodeIdLine = lines.indexOf('      "id": "root",');

    expect(propsIdLine).toBeGreaterThan(-1);
    expect(nodeIdLine).toBeGreaterThan(-1);
    expect(findSchemaLine(formatted, 'root')).toBe(nodeIdLine + 1);
  });

  it('草稿暂时不完整时回退逐行查找仍可定位', () => {
    const text =
      '{\n  "schemas": [\n    {\n      "id": "root",\n      // 临时注释\n    }\n  ]\n}';
    expect(findSchemaLine(text, 'root')).toBe(4);
  });
});
