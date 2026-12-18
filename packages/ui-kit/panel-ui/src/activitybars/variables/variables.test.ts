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
});
