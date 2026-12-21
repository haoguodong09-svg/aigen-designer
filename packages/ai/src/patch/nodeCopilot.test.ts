import type { PageSchema } from '@aigen-designer/types';

import { describe, expect, it } from 'vitest';

import {
  buildNodeCopilotPrompt,
  parseNodeCopilotOutput,
  replaceNodeInPageSchema,
} from './nodeCopilot';

describe('nodeCopilot', () => {
  it('构造局部上下文、解析代码块并保持节点 id 不变支持原地预览与还原', () => {
    const pageSchema: PageSchema = {
      methods: {},
      schemas: [
        {
          id: 'root',
          label: '页面',
          type: 'page',
          children: [
            {
              field: 'email',
              id: 'input_1',
              label: '邮箱',
              props: { placeholder: '旧提示' },
              type: 'input',
            },
          ],
        },
      ],
    };

    const { node: original, systemPrompt } = buildNodeCopilotPrompt(
      pageSchema,
      'input_1',
    );
    expect(systemPrompt).toContain('input_1');
    expect(systemPrompt).toContain('page#root');

    const parsed = parseNodeCopilotOutput(
      '```json\n{"id":"wrong_id","type":"input","label":"企业邮箱","props":{"placeholder":"请输入企业邮箱"}}\n```',
      original,
    );
    expect(parsed.id).toBe('input_1');
    expect(parsed.label).toBe('企业邮箱');

    expect(replaceNodeInPageSchema(pageSchema, 'input_1', parsed)).toBe(true);
    expect(pageSchema.schemas[0].children?.[0].label).toBe('企业邮箱');

    expect(replaceNodeInPageSchema(pageSchema, 'input_1', original)).toBe(true);
    expect(pageSchema.schemas[0].children?.[0].label).toBe('邮箱');
  });
});
