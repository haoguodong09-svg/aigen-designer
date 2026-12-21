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
    expect(blocks[2].type).toBe('list');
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
});
