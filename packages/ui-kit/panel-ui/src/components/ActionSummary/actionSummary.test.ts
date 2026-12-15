import type { PageSchema } from '@aigen-designer/types';

import { describe, expect, it } from 'vitest';

import { getActionSummaryText } from './actionSummary';

describe('getActionSummaryText modal formatting', () => {
  const pageSchema = {
    schemas: [
      {
        id: 'root',
        type: 'page',
        children: [
          {
            id: 'modal_edit',
            label: '用户编辑弹窗',
            type: 'modal',
          },
        ],
      },
    ],
  } as unknown as PageSchema;

  it('为模态框动作生成自然语言摘要', () => {
    expect(
      getActionSummaryText(
        {
          args: '[]',
          componentId: 'modal_edit',
          methodName: 'open',
          type: 'component',
        },
        pageSchema,
      ),
    ).toBe('打开弹窗「用户编辑弹窗」');

    expect(
      getActionSummaryText(
        {
          args: '[]',
          componentId: 'modal_edit',
          methodName: 'close',
          type: 'component',
        },
        pageSchema,
      ),
    ).toBe('关闭弹窗「用户编辑弹窗」');

    expect(
      getActionSummaryText(
        {
          args: '["新增用户"]',
          componentId: 'modal_edit',
          methodName: 'setTitle',
          type: 'component',
        },
        pageSchema,
      ),
    ).toBe('设置弹窗「用户编辑弹窗」标题为 新增用户');

    expect(
      getActionSummaryText(
        {
          args: '[true]',
          componentId: 'modal_edit',
          methodName: 'setConfirmLoading',
          type: 'component',
        },
        pageSchema,
      ),
    ).toBe('设置弹窗「用户编辑弹窗」加载状态为 true');
  });
});
