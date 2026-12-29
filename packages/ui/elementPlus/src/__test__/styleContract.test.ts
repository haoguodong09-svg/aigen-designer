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

describe('elementPlus adapter stylesheet contract', () => {
  it('compiles index.less cleanly and avoids global .el-input !important and inline form 175px width overrides', async () => {
    const source = readFileSync(lessFilePath, 'utf8');
    const { css } = await less.render(source, { filename: lessFilePath });

    expect(css.length).toBeGreaterThan(0);

    // 不得强行覆写 .el-input width: 100% !important（会破坏用户内联 style.width、分页跳页框及日期选择器宽度）
    expect(css).not.toMatch(
      /\.el-input\s*\{[^}]*width\s*:\s*100%\s*!important/,
    );
    expect(css).not.toMatch(
      /\.aigen-(?:designer-main|render-scope)\s+\.el-input\b/,
    );

    // 不得将 .el-form--inline .el-form-item__content 锁死为 175px（会压垮 daterange 与多按钮组）
    expect(css).not.toMatch(/\.el-form--inline\s+\.el-form-item__content\b/);
    expect(css).not.toContain('175px');

    // 保留空态内联表单画布占位规则
    expect(css).toContain(
      '.el-form--inline > .aigen-draggable-range:not(.is-contents)',
    );
  });
});
