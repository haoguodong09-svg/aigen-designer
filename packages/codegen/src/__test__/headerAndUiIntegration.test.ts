/* eslint-disable perfectionist/sort-imports */
import { createPluginManager, pluginManager } from '@aigen-designer/manager';
import { DESIGNER_CONTEXT_KEY, usePanel } from '@aigen-designer/hooks';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { nextTick, reactive } from 'vue';
/* eslint-enable perfectionist/sort-imports */

import {
  CODEGEN_HEADER_ACTION_ID,
  CODEGEN_MODAL_OVERLAY_ID,
  setupCodegen,
} from '../setupCodegen';
import CodegenHeaderTrigger from '../ui/CodegenHeaderTrigger.vue';
import CodegenModal from '../ui/CodegenModal.vue';
import { useCodegenModalState } from '../ui/runtime';

async function waitForCondition(
  predicate: () => boolean,
  label: string,
  timeoutMs = 5000,
): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start >= timeoutMs) {
      throw new Error(`Timed out waiting for: ${label}`);
    }
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await nextTick();
}

describe('Header extension points & Codegen UI modal integration', () => {
  it('supports generic headerActions & overlays registration, sorting, hide/show in usePanel', () => {
    const panel = usePanel();
    panel.registerHeaderAction({
      component: { template: '<button>B</button>' },
      id: 'act-b',
      sort: 200,
      title: 'B',
    });
    panel.registerHeaderAction({
      component: { template: '<button>A</button>' },
      id: 'act-a',
      sort: 100,
      title: 'A',
    });
    expect(panel.headerActions.value.map((i) => i.id)).toEqual([
      'act-a',
      'act-b',
    ]);

    panel.hideHeaderAction('act-a');
    expect(panel.headerActions.value.map((i) => i.id)).toEqual(['act-b']);
    panel.showHeaderAction('act-a');
    expect(panel.headerActions.value.map((i) => i.id)).toEqual([
      'act-a',
      'act-b',
    ]);

    panel.registerOverlay({
      component: { template: '<div />' },
      id: 'ov-1',
      title: 'Overlay 1',
    });
    expect(panel.overlays.value.map((i) => i.id)).toEqual(['ov-1']);
    panel.hideOverlay('ov-1');
    expect(panel.overlays.value).toHaveLength(0);
    panel.showOverlay('ov-1');
    expect(panel.overlays.value).toHaveLength(1);
  });

  it('registers codegen trigger and modal overlay via setupCodegen(pluginManager)', () => {
    const pm = createPluginManager();
    setupCodegen(pm, { defaultLang: 'ts', defaultMode: 'project' });

    expect(
      pm.panel.headerActions.value.some(
        (a) => a.id === CODEGEN_HEADER_ACTION_ID,
      ),
    ).toBe(true);
    expect(
      pm.panel.overlays.value.some((o) => o.id === CODEGEN_MODAL_OVERLAY_ID),
    ).toBe(true);
  });

  it('opens CodegenModal on trigger click and updates virtual file tree when switching options', async () => {
    pluginManager.global.uiLibrary = 'antd';
    const modalState = useCodegenModalState();
    modalState.close();

    const triggerWrapper = mount(CodegenHeaderTrigger);
    expect(triggerWrapper.text()).toContain('出码');

    const mockPageSchema = reactive({
      css: '.demo-box { color: blue; }',
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'cp1',
              type: 'color-picker',
              field: 'color',
              input: true,
              label: '颜色',
            },
          ],
        },
      ],
    });

    const modalWrapper = mount(CodegenModal, {
      global: {
        provide: {
          [DESIGNER_CONTEXT_KEY as symbol]: {
            pageSchema: mockPageSchema,
            props: {},
          },
        },
        stubs: {
          Teleport: true,
        },
      },
    });

    // 点击顶部「出码」按钮打开弹窗
    await triggerWrapper.find('button').trigger('click');
    await waitForCondition(
      () =>
        modalState.isOpen.value &&
        !modalWrapper.find('.aigen-cg-progress-bar').exists() &&
        modalWrapper.text().includes('ColorPicker.vue'),
      'initial project generation',
    );

    expect(modalState.isOpen.value).toBe(true);
    expect(modalWrapper.text()).toContain('源码直出');
    // 完整工程模式展示三栏工作台（左配置 + 中文件树 + 右代码区）
    expect(modalWrapper.find('.aigen-cg-config').exists()).toBe(true);
    expect(modalWrapper.find('.aigen-cg-explorer').exists()).toBe(true);
    expect(modalWrapper.find('.aigen-cg-viewer').exists()).toBe(true);
    // 自动识别 Ant Design Vue 且工程模式抽离 ColorPicker.vue（Tier 1 纯净页不生成 usePageContext.ts）
    expect(modalWrapper.text()).toContain('ColorPicker.vue');
    expect(modalWrapper.text()).not.toContain('usePageContext.ts');

    // 文件树搜索过滤
    const searchInput = modalWrapper.find('.aigen-cg-explorer__search-input');
    await searchInput.setValue('ColorPicker');
    await nextTick();
    expect(modalWrapper.find('.aigen-cg-tree').text()).toContain(
      'ColorPicker.vue',
    );
    expect(modalWrapper.find('.aigen-cg-tree').text()).not.toContain(
      'package.json',
    );
    await searchInput.setValue('');
    await nextTick();

    // 切换到「单页 SFC」模式：自动隐藏中栏文件树，代码区舒展铺满
    const sfcBtn = modalWrapper
      .findAll('.aigen-cg-seg button')
      .find((b) => b.text().includes('单页 SFC'));
    expect(sfcBtn).toBeDefined();
    await sfcBtn?.trigger('click');
    await waitForCondition(
      () =>
        !modalWrapper.find('.aigen-cg-explorer').exists() &&
        !modalWrapper.find('.aigen-cg-progress-bar').exists() &&
        modalWrapper.text().includes('ANTD_COLOR_PICKER_SFC_DOWNGRADE'),
      'single-sfc mode switch',
    );
    expect(modalWrapper.find('.aigen-cg-explorer').exists()).toBe(false);
    expect(modalWrapper.text()).toContain('ANTD_COLOR_PICKER_SFC_DOWNGRADE');

    // 切换 CSS scoped 开关
    const scopedCheckbox = modalWrapper.find('.aigen-cg-switch__input');
    await scopedCheckbox.setValue(true);
    await waitForCondition(
      () =>
        !modalWrapper.find('.aigen-cg-progress-bar').exists() &&
        modalWrapper.text().includes('SCOPED_CSS_ENABLED'),
      'scoped css regeneration',
    );
    expect(modalWrapper.text()).toContain(':deep(...)');
    // BUG-10: SCOPED_CSS_ENABLED (info-level) 诊断需展示「信息 1」药丸
    expect(modalWrapper.text()).toContain('SCOPED_CSS_ENABLED');
    const infoPill = modalWrapper.find('.aigen-cg-diag__pill.is-info');
    expect(infoPill.exists()).toBe(true);
    expect(infoPill.text().trim()).toBe('信息 1');

    // 全屏切换与 Esc 先退全屏
    const fullscreenBtn = modalWrapper.find('button[aria-label="全屏预览"]');
    await fullscreenBtn.trigger('click');
    await nextTick();
    expect(modalWrapper.find('.aigen-cg-modal.is-fullscreen').exists()).toBe(
      true,
    );

    modalState.close();
    triggerWrapper.unmount();
    modalWrapper.unmount();
  });

  it('highlights Vue SFC code with Shiki tokens in light and dark themes', async () => {
    const { highlightCodeToLines } = await import('../ui/highlighter');
    const sample = `<script setup lang="ts">\nconst count = 1;\n</script>\n<template><div>{{ count }}</div></template>`;
    const lightLines = await highlightCodeToLines(sample, 'vue', false);
    const darkLines = await highlightCodeToLines(sample, 'vue', true);

    expect(lightLines).toHaveLength(4);
    expect(darkLines).toHaveLength(4);
    const lightColors = new Set(
      lightLines
        .flat()
        .map((t) => t.color)
        .filter(Boolean),
    );
    const darkColors = new Set(
      darkLines
        .flat()
        .map((t) => t.color)
        .filter(Boolean),
    );
    expect(lightColors.size).toBeGreaterThan(2);
    expect(darkColors.size).toBeGreaterThan(2);
    expect([...lightColors]).not.toEqual([...darkColors]);
  });
});
