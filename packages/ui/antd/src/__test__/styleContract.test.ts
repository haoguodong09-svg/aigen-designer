import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const less = require('less') as {
  render: (
    input: string,
    options?: { filename?: string },
  ) => Promise<{ css: string }>;
};

const currentDir = dirname(fileURLToPath(import.meta.url));
const lessFilePath = resolve(currentDir, '../index.less');

describe('antd adapter stylesheet contract', () => {
  it('compiles index.less cleanly and scopes .ant-select width without breaking pagination size changer', async () => {
    const source = readFileSync(lessFilePath, 'utf8');
    const { css } = await less.render(source, { filename: lessFilePath });

    expect(css.length).toBeGreaterThan(0);

    // 不得存在未排除分页条数选择器的宽泛 .ant-select { width: 100% } 规则
    expect(css).not.toMatch(
      /\.aigen-(?:designer-main|render-scope)\s+\.ant-select\s*[,{]/,
    );

    // 常规 Select 保持 100% 宽度，但排除 .ant-pagination-options-size-changer
    expect(css).toContain(
      '.aigen-designer-main .ant-select:not(.ant-pagination-options-size-changer)',
    );
    expect(css).toContain(
      '.aigen-render-scope .ant-select:not(.ant-pagination-options-size-changer)',
    );

    // 显式兜底 ant-design-vue@4.2.6 分页 size-changer 拼写缺陷，确保 width: auto
    expect(css).toMatch(
      /\.aigen-render-scope\s+\.ant-pagination\s+\.ant-select[\s\S]*?width:\s*auto;/,
    );
    expect(css).toMatch(
      /\.aigen-render-scope\s+\.ant-pagination-options-size-changer[\s\S]*?width:\s*auto;/,
    );

    // 在真实 DOM 选择器匹配语义下验证：常规 Select 命中 100%，分页 size-changer 不命中且命中 width: auto
    const scope = document.createElement('div');
    scope.className = 'aigen-render-scope';

    const normalSelect = document.createElement('div');
    normalSelect.className = 'ant-select ant-select-single';
    scope.append(normalSelect);

    const pagination = document.createElement('ul');
    pagination.className = 'ant-pagination ant-table-pagination';
    const sizeChanger = document.createElement('div');
    sizeChanger.className = 'ant-select ant-pagination-options-size-changer';
    pagination.append(sizeChanger);
    scope.append(pagination);

    expect(
      normalSelect.matches(
        '.aigen-render-scope .ant-select:not(.ant-pagination-options-size-changer)',
      ),
    ).toBe(true);
    expect(
      sizeChanger.matches(
        '.aigen-render-scope .ant-select:not(.ant-pagination-options-size-changer)',
      ),
    ).toBe(false);
    expect(
      sizeChanger.matches('.aigen-render-scope .ant-pagination .ant-select'),
    ).toBe(true);
    expect(
      sizeChanger.matches(
        '.aigen-render-scope .ant-pagination-options-size-changer',
      ),
    ).toBe(true);
  });
});
