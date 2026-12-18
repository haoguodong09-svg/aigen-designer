import { describe, expect, it } from 'vitest';

import { normalizeImportedPageSchema } from './pageSchemaImport';

describe('normalizeImportedPageSchema', () => {
  it('迁移旧版 canvas.mode 与 componentProps 且不修改调用方对象', () => {
    const input = {
      canvas: { mode: 'pc' },
      schemas: [
        {
          componentProps: { text: '旧属性' },
          id: 'root',
          type: 'page',
        },
      ],
    };
    const normalized = normalizeImportedPageSchema(input);

    expect(normalized.canvas?.mode).toBe('desktop');
    expect(normalized.schemas[0].props).toEqual({ text: '旧属性' });
    expect(normalized.schemas[0].componentProps).toBeUndefined();
    expect(input.canvas.mode).toBe('pc');
    expect(input.schemas[0].componentProps).toEqual({ text: '旧属性' });
  });

  it('兼容旧版 k-form-design 数据并丢弃旧版 script', () => {
    const normalized = normalizeImportedPageSchema({
      config: { layout: 'vertical' },
      script: 'const x = 1;',
      list: [],
    });

    expect(Array.isArray(normalized.schemas)).toBe(true);
    expect(normalized.schemas[0].type).toBe('page');
    expect(
      (normalized as unknown as Record<string, unknown>).script,
    ).toBeUndefined();
    expect(normalized.methods).toEqual({});
  });

  it('拒绝非对象输入', () => {
    expect(() => normalizeImportedPageSchema(null)).toThrow(
      '页面 Schema 必须是对象',
    );
    expect(() => normalizeImportedPageSchema([])).toThrow(
      '页面 Schema 必须是对象',
    );
  });
});
