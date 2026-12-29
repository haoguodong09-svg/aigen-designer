import type { PageSchema } from '@aigen-designer/types';

import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, nextTick } from 'vue';

import { pluginManager } from '@aigen-designer/manager';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import AigenBuilder from '../src/builder.vue';

async function waitForReady(
  vm: { ready: boolean },
  maxRetries = 60,
): Promise<void> {
  for (let i = 0; i < maxRetries; i++) {
    await flushPromises();
    await nextTick();
    if (vm.ready) {
      return;
    }
    await new Promise((r) => setTimeout(r, 20));
  }
}

function createSchema(css?: string): PageSchema {
  return {
    ...(css === undefined ? {} : { css }),
    schemas: [
      {
        id: 'root',
        label: '页面',
        props: {},
        type: 'page',
        children: [
          {
            id: 'parity_box',
            label: '测试容器',
            props: {},
            type: 'test-style-parity-box',
          },
        ],
      },
    ],
  };
}

describe('AigenBuilder style parity & pageSchema.css lifecycle', () => {
  beforeAll(() => {
    pluginManager.component.add(
      'test-style-parity-box',
      defineComponent({
        name: 'TestStyleParityBox',
        setup() {
          return () => h('div', { class: 'parity-box' }, 'parity');
        },
      }),
    );
    pluginManager.designer.initialized.value = true;
  });

  afterEach(() => {
    document
      .querySelectorAll('style[data-aigen-page-css="builder"]')
      .forEach((el) => el.remove());
  });

  it('attaches both aigen-scoped and aigen-render-scope classes to .aigen-builder-main', async () => {
    const wrapper = mount(AigenBuilder, {
      props: {
        pageSchema: createSchema(),
      },
    });
    try {
      await waitForReady(wrapper.vm as unknown as { ready: boolean });

      const main = wrapper.find('.aigen-builder-main');
      expect(main.exists()).toBe(true);
      expect(main.classes()).toContain('aigen-scoped');
      expect(main.classes()).toContain('aigen-render-scope');
    } finally {
      wrapper.unmount();
    }
  });

  it('injects, updates, clears, and cleans up <style data-aigen-page-css="builder"> with pageSchema.css lifecycle', async () => {
    const queryBuilderStyles = () =>
      document.head.querySelectorAll<HTMLStyleElement>(
        'style[data-aigen-page-css="builder"]',
      );

    // 1. 初始带 pageSchema.css 时注入单个 <style data-aigen-page-css="builder">
    const wrapper = mount(AigenBuilder, {
      props: {
        pageSchema: createSchema('.custom-box { color: rgb(255, 0, 0); }'),
      },
    });
    try {
      await flushPromises();
      await nextTick();

      expect(queryBuilderStyles()).toHaveLength(1);
      expect(queryBuilderStyles()[0]?.textContent).toBe(
        '.custom-box { color: rgb(255, 0, 0); }',
      );

      // 2. pageSchema.css 变更时原地更新，不重复创建标签
      await wrapper.setProps({
        pageSchema: createSchema('.custom-box { color: rgb(0, 128, 0); }'),
      });
      await flushPromises();
      await nextTick();

      expect(queryBuilderStyles()).toHaveLength(1);
      expect(queryBuilderStyles()[0]?.textContent).toBe(
        '.custom-box { color: rgb(0, 128, 0); }',
      );

      // 3. pageSchema.css 清空（空字符串/空白）或省略时移除 <style>
      await wrapper.setProps({
        pageSchema: createSchema('   '),
      });
      await flushPromises();
      await nextTick();

      expect(queryBuilderStyles()).toHaveLength(0);

      // 4. 重新注入后改为未设置 css 字段的 schema，同样移除 <style>
      await wrapper.setProps({
        pageSchema: createSchema('.custom-box { opacity: 0.8; }'),
      });
      await flushPromises();
      await nextTick();
      expect(queryBuilderStyles()).toHaveLength(1);

      await wrapper.setProps({
        pageSchema: createSchema(undefined),
      });
      await flushPromises();
      await nextTick();
      expect(queryBuilderStyles()).toHaveLength(0);

      // 5. 重新注入后卸载组件时自动清理 <style>
      await wrapper.setProps({
        pageSchema: createSchema('.custom-box { font-weight: 700; }'),
      });
      await flushPromises();
      await nextTick();

      expect(queryBuilderStyles()).toHaveLength(1);
      expect(queryBuilderStyles()[0]?.textContent).toBe(
        '.custom-box { font-weight: 700; }',
      );
    } finally {
      wrapper.unmount();
    }

    expect(queryBuilderStyles()).toHaveLength(0);
  });

  it('immediately removes <style data-aigen-page-css="builder"> when pageSchema transitions to null or empty schemas and cleanly re-injects afterwards', async () => {
    const queryBuilderStyles = () =>
      document.head.querySelectorAll<HTMLStyleElement>(
        'style[data-aigen-page-css="builder"]',
      );

    const wrapper = mount(AigenBuilder, {
      props: {
        pageSchema: createSchema('.custom-box { color: rgb(255, 0, 0); }'),
      },
    });
    try {
      await flushPromises();
      await nextTick();

      expect(queryBuilderStyles()).toHaveLength(1);
      expect(queryBuilderStyles()[0]?.textContent).toBe(
        '.custom-box { color: rgb(255, 0, 0); }',
      );

      // 1. 切换为 null 时立即移除 <style>
      await wrapper.setProps({
        pageSchema: null,
      });
      await flushPromises();
      await nextTick();

      expect(queryBuilderStyles()).toHaveLength(0);

      // 2. 重新设置带 css 的 schema 后干净重新注入
      await wrapper.setProps({
        pageSchema: createSchema('.custom-box { color: rgb(0, 0, 255); }'),
      });
      await flushPromises();
      await nextTick();

      expect(queryBuilderStyles()).toHaveLength(1);
      expect(queryBuilderStyles()[0]?.textContent).toBe(
        '.custom-box { color: rgb(0, 0, 255); }',
      );

      // 3. 切换为空 schemas: []（即使携带 css 字段）时同样立即移除 <style>
      await wrapper.setProps({
        pageSchema: {
          css: '.stale-empty { display: none; }',
          schemas: [],
        },
      });
      await flushPromises();
      await nextTick();

      expect(queryBuilderStyles()).toHaveLength(0);

      // 4. 再次设置带 css 的新 schema（含此前已使用过的相同 css）后正常重新注入
      await wrapper.setProps({
        pageSchema: createSchema('.custom-box { color: rgb(0, 0, 255); }'),
      });
      await flushPromises();
      await nextTick();

      expect(queryBuilderStyles()).toHaveLength(1);
      expect(queryBuilderStyles()[0]?.textContent).toBe(
        '.custom-box { color: rgb(0, 0, 255); }',
      );
    } finally {
      wrapper.unmount();
    }

    expect(queryBuilderStyles()).toHaveLength(0);
  });
});
