import type { Component } from 'vue';

import { mount } from '@vue/test-utils';
import { nextTick, reactive, ref } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化触发 useFormSchema 未定义
import { pluginManager } from '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
import { DESIGNER_CONTEXT_KEY, PAGE_MANAGER_KEY } from '@aigen-designer/hooks';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

let VariablesPanel: Component;
let wrapper: null | ReturnType<typeof mount> = null;
let lastDesignerContext: null | {
  pageSchema: { vars: Record<string, unknown> };
  revoke: { push: ReturnType<typeof vi.fn> };
} = null;

beforeAll(async () => {
  vi.spyOn(pluginManager.global.$message, 'success').mockImplementation(
    () => {},
  );
  vi.spyOn(pluginManager.global.$message, 'error').mockImplementation(() => {});

  const module = await import('./variables.vue');
  VariablesPanel = module.default;
});

function mountVariablesPanel() {
  const designerContext = {
    pageSchema: reactive({ vars: {} }),
    revoke: { push: vi.fn() },
  };
  lastDesignerContext =
    designerContext as unknown as typeof lastDesignerContext;
  const pageManager = {
    applyVarsSchema: vi.fn(),
    vars: ref({}),
  };

  wrapper = mount(VariablesPanel, {
    attachTo: document.body,
    global: {
      provide: {
        [DESIGNER_CONTEXT_KEY as symbol]: designerContext,
        [PAGE_MANAGER_KEY as symbol]: pageManager,
      },
    },
  });

  return wrapper;
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  lastDesignerContext = null;
  document.body.innerHTML = '';
});

describe('变量面板', () => {
  it('收起活动栏时同步关闭添加变量抽屉', async () => {
    const panel = mountVariablesPanel();
    await nextTick();

    await panel.find('.aigen-var-create-btn').trigger('click');
    await nextTick();

    expect(document.body.querySelector('.aigen-var-drawer')).not.toBeNull();

    (panel.vm as unknown as { discardChanges: () => void }).discardChanges();

    await vi.waitFor(() => {
      expect(document.body.querySelector('.aigen-var-drawer')).toBeNull();
    });
  });

  it('编辑中的变量被外部清空（画布清空/撤销重做）时自动关闭编辑抽屉并重置编辑态', async () => {
    const panel = mountVariablesPanel();
    const context = lastDesignerContext;
    if (!context) throw new Error('designer context not initialized');
    context.pageSchema.vars = { token: 'abc' };
    await nextTick();

    await panel.find('.aigen-var-item').trigger('click');
    await nextTick();
    expect(document.body.querySelector('.aigen-var-drawer')).not.toBeNull();

    // 模拟画布清空重置 vars
    context.pageSchema.vars = {};
    await nextTick();

    await vi.waitFor(() => {
      expect(document.body.querySelector('.aigen-var-drawer')).toBeNull();
    });
    expect((panel.vm as any).discardChanges).toBeTypeOf('function');
  });

  it('删除确认框指向的变量被外部移除时自动关闭确认框', async () => {
    const panel = mountVariablesPanel();
    const context = lastDesignerContext;
    if (!context) throw new Error('designer context not initialized');
    context.pageSchema.vars = { token: 'abc' };
    await nextTick();

    await panel.find('.aigen-var-icon-btn.is-danger').trigger('click');
    await nextTick();
    expect(document.body.querySelector('.aigen-var-confirm')).not.toBeNull();

    // 模拟外部（画布清空/撤销重做）删除该变量
    context.pageSchema.vars = {};
    await nextTick();

    await vi.waitFor(() => {
      expect(document.body.querySelector('.aigen-var-confirm')).toBeNull();
    });
  });
});
