import { describe, expect, it } from 'vitest';

import { parseInlineTokens, parseMarkdownBlocks } from './markdownParser';

describe('markdownParser', () => {
  it('安全解析标题、列表、加粗、行内代码与代码块（纯 token，无 raw HTML）', () => {
    const md = [
      '## 修改汇总',
      '',
      '已更新 **username** 的 `placeholder` 属性。',
      '',
      '- 新增校验规则',
      '  - 子项规则',
      '- 绑定变量 `vars.user`',
      '',
      '```json',
      '{"ok":true}',
      '```',
    ].join('\n');

    const blocks = parseMarkdownBlocks(md);
    expect(blocks).toHaveLength(4);
    expect(blocks[0].type).toBe('heading');
    expect(blocks[1].type).toBe('paragraph');
    expect(blocks[2]).toEqual({
      ordered: false,
      type: 'list',
      items: [
        { level: 0, tokens: [{ text: '新增校验规则', type: 'text' }] },
        { level: 1, tokens: [{ text: '子项规则', type: 'text' }] },
        {
          level: 0,
          tokens: [
            { text: '绑定变量 ', type: 'text' },
            { text: 'vars.user', type: 'code' },
          ],
        },
      ],
    });
    expect(blocks[3]).toEqual({
      code: '{"ok":true}',
      lang: 'json',
      type: 'code',
    });

    const inline = parseInlineTokens('<script>alert(1)</script> **安全**');
    expect(inline[0]).toEqual({
      text: '<script>alert(1)</script> ',
      type: 'text',
    });
    expect(inline[1]).toEqual({ text: '安全', type: 'bold' });
  });

  it('解析 gfm 表格、对齐方式、转义竖线与列数补齐', () => {
    const md = [
      '说明文字',
      '| 节点 ID | 类型 | 配置 |',
      '|:---|:---:|---:|',
      '| `leave_name` | input | **必填** |',
      '| `leave_rule` | text | a \\| b |',
      '| `partial` | button |',
    ].join('\n');

    const blocks = parseMarkdownBlocks(md);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].type).toBe('paragraph');

    const table = blocks[1];
    expect(table.type).toBe('table');
    if (table.type !== 'table') return;

    expect(table.alignments).toEqual(['left', 'center', 'right']);
    expect(table.headers).toHaveLength(3);
    expect(table.rows).toHaveLength(3);
    expect(table.rows[0][0]).toEqual([{ text: 'leave_name', type: 'code' }]);
    expect(table.rows[0][2]).toEqual([{ text: '必填', type: 'bold' }]);
    expect(table.rows[1][2]).toEqual([{ text: 'a | b', type: 'text' }]);
    expect(table.rows[2]).toHaveLength(3);
    expect(table.rows[2][2]).toEqual([]);
  });

  it('残缺表格回退为段落', () => {
    const blocks = parseMarkdownBlocks('| a | b |\nnot a separator');
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe('paragraph');
  });

  it('解析引用块、分割线、h4 与删除线', () => {
    const md = [
      '#### 细节说明',
      '> 第一行引用',
      '> 第二行 ~~旧逻辑~~',
      '',
      '---',
    ].join('\n');

    const blocks = parseMarkdownBlocks(md);
    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toMatchObject({ level: 4, type: 'heading' });
    expect(blocks[1]).toEqual({
      lines: [
        [{ text: '第一行引用', type: 'text' }],
        [
          { text: '第二行 ', type: 'text' },
          { text: '旧逻辑', type: 'strike' },
        ],
      ],
      type: 'blockquote',
    });
    expect(blocks[2]).toEqual({ type: 'hr' });
  });

  it('仅放行 http 与 https 安全链接，拒绝 javascript 协议', () => {
    const tokens = parseInlineTokens(
      '[官方文档](https://example.com) [危险](javascript:alert(1))',
    );
    expect(tokens).toContainEqual({
      href: 'https://example.com',
      text: '官方文档',
      type: 'link',
    });
    expect(
      tokens.some((tok) => tok.type === 'link' && tok.href.startsWith('java')),
    ).toBe(false);
  });
});
