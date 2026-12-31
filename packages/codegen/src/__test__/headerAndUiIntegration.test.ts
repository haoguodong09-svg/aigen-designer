/* eslint-disable perfectionist/sort-imports */
import { createPluginManager, pluginManager } from '@aigen-designer/manager';
import { DESIGNER_CONTEXT_KEY, usePanel } from '@aigen-designer/hooks';
import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import {
  defineAsyncComponent,
  defineComponent,
  h,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
} from 'vue';
/* eslint-enable perfectionist/sort-imports */

import {
  CODEGEN_HEADER_ACTION_ID,
  CODEGEN_MODAL_OVERLAY_ID,
  setupCodegen,
} from '../setupCodegen';
import CodegenHeaderTrigger from '../ui/CodegenHeaderTrigger.vue';
import CodegenModal from '../ui/CodegenModal.vue';
import * as highlighterModule from '../ui/highlighter';
import {
  getInstalledCodegenOptions,
  setInstalledCodegenOptions,
  useCodegenModalState,
} from '../ui/runtime';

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
    // 所有图标均已切换为标准 iconfont（AigenIcon），零手写内联 svg
    expect(triggerWrapper.findAll('svg')).toHaveLength(0);
    expect(triggerWrapper.find('.iconfont.icon--aigen--code').exists()).toBe(
      true,
    );
    expect(modalWrapper.findAll('svg')).toHaveLength(0);
    expect(
      modalWrapper.find('.iconfont.icon--aigen--search-rounded').exists(),
    ).toBe(true);
    expect(
      modalWrapper
        .find('.iconfont.icon--aigen--folder-outline-rounded')
        .exists(),
    ).toBe(true);
    expect(modalWrapper.find('.iconfont.icon--aigen--vue').exists()).toBe(true);
    expect(
      modalWrapper.find('.iconfont.icon--aigen--download-rounded').exists(),
    ).toBe(true);
    // 完整工程模式展示三栏工作台（左配置 + 中文件树 + 右代码区）
    expect(modalWrapper.find('.aigen-cg-config').exists()).toBe(true);
    expect(modalWrapper.find('.aigen-cg-explorer').exists()).toBe(true);
    expect(modalWrapper.find('.aigen-cg-viewer').exists()).toBe(true);
    // 未注册 monacoEditor 时回退到 Shiki 预览分支
    expect(modalWrapper.find('pre.aigen-cg-code').exists()).toBe(true);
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

    // 全屏切换与 Esc 先退全屏、再关弹窗
    const fullscreenBtn = modalWrapper.find('button[aria-label="全屏预览"]');
    await fullscreenBtn.trigger('click');
    await nextTick();
    expect(modalWrapper.find('.aigen-cg-modal.is-fullscreen').exists()).toBe(
      true,
    );

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(modalWrapper.find('.aigen-cg-modal.is-fullscreen').exists()).toBe(
      false,
    );
    expect(modalState.isOpen.value).toBe(true);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(modalState.isOpen.value).toBe(false);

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

  it('uses unified MonacoEditor from pluginManager when registered, syncs language/value on file switch, and respects prevented Escape', async () => {
    const setValueSpy = vi.fn();
    const setScrollTopSpy = vi.fn();
    const setScrollLeftSpy = vi.fn();
    const layoutSpy = vi.fn();
    let currentEditorText = '';

    const MockMonacoEditor = defineComponent({
      name: 'MockMonacoEditor',
      props: {
        allowFullscreen: Boolean,
        autoToggleTheme: Boolean,
        bordered: Boolean,
        config: Object,
        language: String,
        lineNumbers: String,
        modelValue: String,
        readOnly: Boolean,
        showFormatBtn: Boolean,
      },
      setup(props, { expose }) {
        currentEditorText = props.modelValue ?? '';
        expose({
          getEditor: () => ({
            getValue: () => currentEditorText,
            layout: layoutSpy,
            setScrollLeft: setScrollLeftSpy,
            setScrollTop: setScrollTopSpy,
          }),
          setValue: (next: string) => {
            currentEditorText = next;
            setValueSpy(next);
          },
        });
        return () =>
          h('div', {
            class: 'mock-monaco-editor',
            'data-allow-fullscreen': String(props.allowFullscreen),
            'data-auto-toggle-theme': String(props.autoToggleTheme),
            'data-language': props.language,
            'data-readonly': String(props.readOnly),
            'data-show-format-btn': String(props.showFormatBtn),
            'data-validation': String(
              (props.config as Record<string, unknown> | undefined)
                ?.renderValidationDecorations,
            ),
          });
      },
    });

    // 模拟生产环境 defineAsyncComponent 延迟加载 MonacoEditor 的挂载竞态
    const deferred: {
      resolve: ((comp: typeof MockMonacoEditor) => void) | null;
    } = {
      resolve: null,
    };
    const AsyncMockMonacoEditor = defineAsyncComponent(
      () =>
        new Promise<typeof MockMonacoEditor>((resolve) => {
          deferred.resolve = resolve;
        }),
    );

    const prevMonaco = pluginManager.component.get('monacoEditor');
    pluginManager.component.add('monacoEditor', AsyncMockMonacoEditor, 1000);

    const rafSpy = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((cb) => {
        cb(0);
        return 1;
      });

    const modalState = useCodegenModalState();
    modalState.close();

    const mockPageSchema = reactive({
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [],
        },
      ],
    });

    let modalWrapper: null | ReturnType<typeof mount> = null;

    try {
      modalWrapper = mount(CodegenModal, {
        attachTo: document.body,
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

      modalState.open();
      await waitForCondition(
        () =>
          !modalWrapper?.find('.aigen-cg-progress-bar').exists() &&
          Boolean(deferred.resolve),
        'initial generation completed before async monaco resolves',
      );

      // 延迟 resolve 异步 MonacoEditor，验证内容就绪早于编辑器挂载时不丢失
      deferred.resolve?.(MockMonacoEditor);
      await waitForCondition(
        () => Boolean(modalWrapper?.find('.mock-monaco-editor').exists()),
        'async monaco editor mount',
      );

      const monacoEl = modalWrapper.find('.mock-monaco-editor');
      expect(monacoEl.exists()).toBe(true);
      expect(modalWrapper.find('.aigen-cg-code').exists()).toBe(false);
      expect(monacoEl.attributes('data-readonly')).toBe('true');
      expect(monacoEl.attributes('data-auto-toggle-theme')).toBe('true');
      expect(monacoEl.attributes('data-allow-fullscreen')).toBe('false');
      expect(monacoEl.attributes('data-show-format-btn')).toBe('false');
      expect(monacoEl.attributes('data-validation')).toBe('off');
      expect(monacoEl.attributes('data-language')).toBe('vue');
      expect(currentEditorText).toContain('<template>');

      // 切换到 package.json，验证 language 切换为 json 且同步内容并重置滚动条
      const pkgRow = modalWrapper
        .findAll('.aigen-cg-tree__item')
        .find((el) => el.text().includes('package.json'));
      expect(pkgRow).toBeDefined();
      await pkgRow?.trigger('click');
      await nextTick();

      expect(
        modalWrapper.find('.mock-monaco-editor').attributes('data-language'),
      ).toBe('json');
      expect(setValueSpy).toHaveBeenCalled();
      expect(setScrollTopSpy).toHaveBeenCalledWith(0);
      expect(setScrollLeftSpy).toHaveBeenCalledWith(0);

      // 全屏切换触发 Monaco layout() 重算
      const fullscreenBtn = modalWrapper.find('button[aria-label="全屏预览"]');
      await fullscreenBtn.trigger('click');
      await nextTick();
      expect(layoutSpy).toHaveBeenCalled();

      // 1) 弹窗外部控件已消费 Escape（defaultPrevented=true）时不退出全屏也不关闭弹窗
      const externalPreventedEsc = new KeyboardEvent('keydown', {
        cancelable: true,
        key: 'Escape',
      });
      externalPreventedEsc.preventDefault();
      window.dispatchEvent(externalPreventedEsc);
      await nextTick();
      expect(modalWrapper.find('.aigen-cg-modal.is-fullscreen').exists()).toBe(
        true,
      );
      expect(modalState.isOpen.value).toBe(true);

      // 2) 输入法组合态（isComposing=true）按 Escape 不误关闭
      const composingEsc = new KeyboardEvent('keydown', {
        isComposing: true,
        key: 'Escape',
      });
      window.dispatchEvent(composingEsc);
      await nextTick();
      expect(modalWrapper.find('.aigen-cg-modal.is-fullscreen').exists()).toBe(
        true,
      );

      // 3) 模拟 Monaco 查找框可见时的 Escape：不退出全屏、不关闭弹窗
      const fakeMonacoRoot = document.createElement('div');
      fakeMonacoRoot.className = 'monaco-editor';
      const fakeFindWidget = document.createElement('div');
      fakeFindWidget.className = 'find-widget visible';
      fakeMonacoRoot.append(fakeFindWidget);
      modalWrapper
        .find('.aigen-cg-code-wrap--monaco')
        .element.append(fakeMonacoRoot);

      const findEsc = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Escape',
      });
      findEsc.preventDefault();
      fakeFindWidget.dispatchEvent(findEsc);
      await nextTick();
      expect(modalWrapper.find('.aigen-cg-modal.is-fullscreen').exists()).toBe(
        true,
      );
      expect(modalState.isOpen.value).toBe(true);

      // 4) 查找框关闭后，即使 Monaco 隐藏 textarea 调用了 preventDefault()，按 Esc 仍可先退全屏再关弹窗
      fakeFindWidget.classList.remove('visible');
      const fakeTextarea = document.createElement('textarea');
      fakeMonacoRoot.append(fakeTextarea);
      const monacoEsc1 = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Escape',
      });
      monacoEsc1.preventDefault();
      fakeTextarea.dispatchEvent(monacoEsc1);
      await nextTick();
      expect(modalWrapper.find('.aigen-cg-modal.is-fullscreen').exists()).toBe(
        false,
      );
      expect(modalState.isOpen.value).toBe(true);

      const monacoEsc2 = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Escape',
      });
      monacoEsc2.preventDefault();
      fakeTextarea.dispatchEvent(monacoEsc2);
      await nextTick();
      expect(modalState.isOpen.value).toBe(false);
      expect(modalWrapper.find('.aigen-cg-code').exists()).toBe(false);
    } finally {
      rafSpy.mockRestore();
      modalState.close();
      modalWrapper?.unmount();
      pluginManager.component.remove('monacoEditor');
      if (prevMonaco) {
        pluginManager.component.add('monacoEditor', prevMonaco, 99);
      }
    }
  });

  it('reuses mounted MonacoEditor across close/reopen without triggering Shiki highlightCodeToLines', async () => {
    let mountCount = 0;
    let unmountCount = 0;
    let editorText = '';

    const ReusableMonaco = defineComponent({
      name: 'ReusableMonaco',
      props: {
        language: String,
        modelValue: String,
      },
      setup(props, { expose }) {
        editorText = props.modelValue ?? '';
        onMounted(() => {
          mountCount++;
        });
        onBeforeUnmount(() => {
          unmountCount++;
        });
        expose({
          getEditor: () => ({
            getValue: () => editorText,
            layout: vi.fn(),
            setScrollLeft: vi.fn(),
            setScrollTop: vi.fn(),
          }),
          setValue: (next: string) => {
            editorText = next;
          },
        });
        return () => h('div', { class: 'reusable-monaco' }, props.language);
      },
    });

    const prevMonaco = pluginManager.component.get('monacoEditor');
    pluginManager.component.add('monacoEditor', ReusableMonaco, 1000);
    const highlightSpy = vi.spyOn(highlighterModule, 'highlightCodeToLines');
    const modalState = useCodegenModalState();
    modalState.close();

    const mockPageSchema = reactive({
      schemas: [{ id: 'root', type: 'page', children: [] }],
    });

    let modalWrapper: null | ReturnType<typeof mount> = null;
    try {
      modalWrapper = mount(CodegenModal, {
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

      // 首次打开：挂载一次 MonacoEditor，不触发 Shiki
      modalState.open();
      await waitForCondition(
        () =>
          !modalWrapper?.find('.aigen-cg-progress-bar').exists() &&
          Boolean(modalWrapper?.find('.reusable-monaco').exists()),
        'first open with reusable monaco',
      );
      expect(mountCount).toBe(1);
      expect(unmountCount).toBe(0);
      expect(highlightSpy).not.toHaveBeenCalled();

      // 关闭弹窗：通过 v-show 保活，不卸载 MonacoEditor
      modalState.close();
      await nextTick();
      expect(unmountCount).toBe(0);
      expect(highlightSpy).not.toHaveBeenCalled();

      // 再次打开：复用已有 MonacoEditor 实例，零重建且不误触发 Shiki
      modalState.open();
      await waitForCondition(
        () =>
          modalState.isOpen.value &&
          !modalWrapper?.find('.aigen-cg-progress-bar').exists(),
        'reopen generation completed',
      );
      expect(mountCount).toBe(1);
      expect(unmountCount).toBe(0);
      expect(highlightSpy).not.toHaveBeenCalled();
    } finally {
      highlightSpy.mockRestore();
      modalState.close();
      modalWrapper?.unmount();
      pluginManager.component.remove('monacoEditor');
      if (prevMonaco) {
        pluginManager.component.add('monacoEditor', prevMonaco, 99);
      }
    }
  });

  it('debounces rapid pageName typing into a single codegen run', async () => {
    const prevInstalled = { ...getInstalledCodegenOptions() };
    const probeTransform = vi.fn();
    setInstalledCodegenOptions({
      ...prevInstalled,
      plugins: [
        ...(prevInstalled.plugins ?? []),
        {
          name: 'debounce-probe',
          transform: probeTransform,
        },
      ],
    });

    const modalState = useCodegenModalState();
    modalState.close();
    const mockPageSchema = reactive({
      schemas: [{ id: 'root', type: 'page', children: [] }],
    });

    let modalWrapper: null | ReturnType<typeof mount> = null;
    try {
      modalWrapper = mount(CodegenModal, {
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

      modalState.open();
      await waitForCondition(
        () =>
          probeTransform.mock.calls.length === 1 &&
          !modalWrapper?.find('.aigen-cg-progress-bar').exists(),
        'initial generation for debounce test',
      );

      const pageNameInput = modalWrapper.find('#aigen-cg-page-name');
      expect(pageNameInput.exists()).toBe(true);

      // 连续快速输入 4 次，仅应合并为停手后的 1 次重建
      await pageNameInput.setValue('Order');
      await pageNameInput.setValue('OrderList');
      await pageNameInput.setValue('OrderListV');
      await pageNameInput.setValue('OrderListView');
      expect(probeTransform).toHaveBeenCalledTimes(1);

      await waitForCondition(
        () =>
          probeTransform.mock.calls.length === 2 &&
          !modalWrapper?.find('.aigen-cg-progress-bar').exists() &&
          Boolean(modalWrapper?.text().includes('OrderListView.vue')),
        'debounced pageName generation',
      );
      expect(probeTransform).toHaveBeenCalledTimes(2);
    } finally {
      modalState.close();
      modalWrapper?.unmount();
      setInstalledCodegenOptions(prevInstalled);
    }
  });

  it('falls back to Shiki code preview when async MonacoEditor loader rejects', async () => {
    const FailingAsyncMonaco = defineAsyncComponent(() =>
      Promise.reject(new Error('mock monaco chunk load failure')),
    );
    const prevMonaco = pluginManager.component.get('monacoEditor');
    pluginManager.component.add('monacoEditor', FailingAsyncMonaco, 1000);
    const modalState = useCodegenModalState();
    modalState.close();

    const mockPageSchema = reactive({
      schemas: [{ id: 'root', type: 'page', children: [] }],
    });

    let modalWrapper: null | ReturnType<typeof mount> = null;
    try {
      modalWrapper = mount(CodegenModal, {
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

      modalState.open();
      await waitForCondition(
        () =>
          !modalWrapper?.find('.aigen-cg-progress-bar').exists() &&
          Boolean(modalWrapper?.find('pre.aigen-cg-code').exists()),
        'shiki fallback after async monaco rejection',
      );
      expect(modalWrapper.find('pre.aigen-cg-code').exists()).toBe(true);
      expect(modalWrapper.find('pre.aigen-cg-code').text()).toContain(
        '<template>',
      );

      // 重新注册一个新的可用异步 MonacoEditor 后，重开弹窗应自动恢复至 Monaco 视图
      const WorkingMonaco = defineComponent({
        name: 'RecoveredMonaco',
        props: { language: String, modelValue: String },
        setup(props, { expose }) {
          expose({
            getEditor: () => ({
              getValue: () => props.modelValue ?? '',
              layout: vi.fn(),
              setScrollLeft: vi.fn(),
              setScrollTop: vi.fn(),
            }),
            setValue: vi.fn(),
          });
          return () => h('div', { class: 'recovered-monaco' }, props.language);
        },
      });
      const RecoveredAsyncMonaco = defineAsyncComponent(() =>
        Promise.resolve(WorkingMonaco),
      );
      modalState.close();
      await nextTick();
      pluginManager.component.add('monacoEditor', RecoveredAsyncMonaco, 1001);

      modalState.open();
      await waitForCondition(
        () =>
          !modalWrapper?.find('.aigen-cg-progress-bar').exists() &&
          Boolean(modalWrapper?.find('.recovered-monaco').exists()),
        'recovery to newly registered async monaco editor',
      );
      expect(modalWrapper.find('.recovered-monaco').exists()).toBe(true);
      expect(modalWrapper.find('pre.aigen-cg-code').exists()).toBe(false);
    } finally {
      modalState.close();
      modalWrapper?.unmount();
      pluginManager.component.remove('monacoEditor');
      if (prevMonaco) {
        pluginManager.component.add('monacoEditor', prevMonaco, 99);
      }
    }
  });

  it('keeps loading locked and ignores stale in-flight generation when a debounced pageName edit is pending', async () => {
    const prevInstalled = { ...getInstalledCodegenOptions() };
    let callCount = 0;
    const deferredFirst: { release: (() => void) | null } = { release: null };
    setInstalledCodegenOptions({
      ...prevInstalled,
      plugins: [
        ...(prevInstalled.plugins ?? []),
        {
          name: 'slow-first-run',
          async transformEnd() {
            callCount++;
            if (callCount === 1) {
              await new Promise<void>((resolve) => {
                deferredFirst.release = resolve;
              });
            }
          },
        },
      ],
    });

    const modalState = useCodegenModalState();
    modalState.close();
    const mockPageSchema = reactive({
      schemas: [{ id: 'root', type: 'page', children: [] }],
    });

    let modalWrapper: null | ReturnType<typeof mount> = null;
    try {
      modalWrapper = mount(CodegenModal, {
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

      // 打开弹窗触发第 1 次生成，并在 transformEnd 阶段挂起
      modalState.open();
      await waitForCondition(
        () => deferredFirst.release !== null,
        'first generation paused in flight',
      );

      // 在第 1 次生成仍在飞行时输入新页面名，进入 180ms 防抖窗口
      const pageNameInput = modalWrapper.find('#aigen-cg-page-name');
      await pageNameInput.setValue('FreshPage');
      await nextTick();

      // 此时让过期的第 1 次生成返回：不得提前关闭 loading、不得展示旧结果或解锁导出按钮
      deferredFirst.release?.();
      await nextTick();
      await new Promise((resolve) => setTimeout(resolve, 30));
      await nextTick();

      expect(modalWrapper.find('.aigen-cg-progress-bar').exists()).toBe(true);
      expect(modalWrapper.text()).not.toContain('GeneratedPage.vue');
      const exportBtns = modalWrapper.findAll(
        '.aigen-cg-footer__actions button',
      );
      const zipBtn = exportBtns.find((b) => b.text().includes('ZIP'));
      expect(zipBtn?.attributes('disabled')).toBeDefined();

      // 等待 180ms 防抖触发第 2 次生成并完成，最终展示最新 FreshPage.vue
      await waitForCondition(
        () =>
          callCount === 2 &&
          !modalWrapper?.find('.aigen-cg-progress-bar').exists() &&
          Boolean(modalWrapper?.text().includes('FreshPage.vue')),
        'debounced FreshPage generation completed',
      );
      expect(modalWrapper.text()).toContain('FreshPage.vue');
    } finally {
      deferredFirst.release?.();
      modalState.close();
      modalWrapper?.unmount();
      setInstalledCodegenOptions(prevInstalled);
    }
  });

  it('catches post-mount runtime errors from unnamed MonacoEditor via component subtree matching', async () => {
    let shouldThrow = false;
    const UnnamedMonaco = defineComponent({
      props: { language: String, modelValue: String },
      setup(props, { expose }) {
        expose({
          getEditor: () => ({
            getValue: () => props.modelValue ?? '',
            layout: vi.fn(),
            setScrollLeft: vi.fn(),
            setScrollTop: vi.fn(),
          }),
          setValue: vi.fn(),
        });
        return () => {
          if (shouldThrow) {
            throw new Error('simulated post-mount monaco render failure');
          }
          return h('div', { class: 'unnamed-monaco' }, props.language);
        };
      },
    });

    const prevMonaco = pluginManager.component.get('monacoEditor');
    pluginManager.component.add('monacoEditor', UnnamedMonaco, 1002);
    const modalState = useCodegenModalState();
    modalState.close();
    const mockPageSchema = reactive({
      schemas: [{ id: 'root', type: 'page', children: [] }],
    });

    let modalWrapper: null | ReturnType<typeof mount> = null;
    try {
      modalWrapper = mount(CodegenModal, {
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

      modalState.open();
      await waitForCondition(
        () =>
          !modalWrapper?.find('.aigen-cg-progress-bar').exists() &&
          Boolean(modalWrapper?.find('.unnamed-monaco').exists()),
        'unnamed monaco mounted initially',
      );

      // 触发挂载后（如切换文件导致重新渲染）MonacoEditor 内部异常，应精准捕获并降级 Shiki
      shouldThrow = true;
      const pkgRow = modalWrapper
        .findAll('.aigen-cg-tree__item')
        .find((el) => el.text().includes('package.json'));
      await pkgRow?.trigger('click');
      await waitForCondition(
        () => Boolean(modalWrapper?.find('pre.aigen-cg-code').exists()),
        'post-mount monaco error fallback to shiki',
      );
      expect(modalWrapper.find('pre.aigen-cg-code').exists()).toBe(true);
      expect(modalWrapper.find('.unnamed-monaco').exists()).toBe(false);
    } finally {
      modalState.close();
      modalWrapper?.unmount();
      pluginManager.component.remove('monacoEditor');
      if (prevMonaco) {
        pluginManager.component.add('monacoEditor', prevMonaco, 99);
      }
    }
  });
});
