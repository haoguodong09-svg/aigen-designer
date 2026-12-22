import type { PageSchema } from '@aigen-designer/types';

import { defineComponent, h, nextTick } from 'vue';

import { setupAntd } from '@aigen-designer/antd';
import { createPageManager, pluginManager } from '@aigen-designer/manager';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import AigenBuilder from '../src/builder.vue';

function ensureMatchMedia() {
  if (typeof window.matchMedia === 'function') return;
  Object.defineProperty(window, 'matchMedia', {
    value: vi.fn().mockImplementation((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
    writable: true,
  });
}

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

describe('AigenBuilder aigenReady lifecycle', () => {
  beforeAll(() => {
    ensureMatchMedia();
    setupAntd(pluginManager);
    pluginManager.designer.initialized.value = true;
  });

  it('fires root.on.aigenReady even when schema contains a closed modal with unmounted children and a hidden node', async () => {
    const schema: PageSchema = {
      methods: {
        initPage: {
          type: 'JSFunction',
          value: `function initPage() {
            this.vars.initCallCount = (this.vars.initCallCount || 0) + 1;
            this.vars.tableData = [
              { id: '1', name: '订单 A' },
              { id: '2', name: '订单 B' },
            ];
          }`,
        },
      },
      schemas: [
        {
          id: 'root',
          label: '页面',
          on: {
            aigenReady: [{ methodName: 'initPage', type: 'custom' }],
          },
          props: {},
          type: 'page',
          children: [
            {
              field: 'hiddenNote',
              id: 'hidden_note',
              input: true,
              label: '隐藏字段',
              props: { hidden: true },
              type: 'input',
            },
            {
              id: 'edit_modal',
              label: '编辑弹窗',
              props: { title: '编辑订单' },
              type: 'modal',
              children: [
                {
                  id: 'modal_form',
                  label: '弹窗表单',
                  props: { name: 'modalForm' },
                  type: 'form',
                  children: [
                    {
                      field: 'orderName',
                      id: 'modal_order_name',
                      input: true,
                      label: '订单名称',
                      props: {},
                      type: 'input',
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      vars: {
        initCallCount: 0,
        tableData: [],
      },
    };

    const wrapper = mount(AigenBuilder, {
      props: {
        pageSchema: schema,
      },
    });
    try {
      const vm = wrapper.vm as unknown as {
        pageManager: ReturnType<typeof createPageManager>;
        ready: boolean;
      };

      await waitForReady(vm);

      expect(vm.ready).toBe(true);
      expect(wrapper.emitted('ready')).toHaveLength(1);
      expect(vm.pageManager.getVar('initCallCount')).toBe(1);
      expect(vm.pageManager.getVar('tableData')).toEqual([
        { id: '1', name: '订单 A' },
        { id: '2', name: '订单 B' },
      ]);
      // Closed modal children never mounted, yet mountMonitor must not deadlock
      expect(vm.pageManager.mountMonitor.isAllMounted.value).toBe(true);
    } finally {
      wrapper.unmount();
    }
  });

  it('fires root.on.aigenReady strictly once when all nodes mount synchronously before Suspense @resolve', async () => {
    const syncType = 'test-sync-ready-container';
    pluginManager.component.add(
      syncType,
      defineComponent({
        name: 'TestSyncReadyContainer',
        setup() {
          return () => h('div', { class: 'sync-container' }, 'sync-ready');
        },
      }),
    );

    const schema: PageSchema = {
      methods: {
        initSync: {
          type: 'JSFunction',
          value: `function initSync() {
            this.vars.readyCount = (this.vars.readyCount || 0) + 1;
            this.vars.loaded = true;
          }`,
        },
      },
      schemas: [
        {
          id: 'sync_root',
          label: '同步根容器',
          on: {
            aigenReady: [{ methodName: 'initSync', type: 'custom' }],
          },
          props: {},
          type: syncType,
        },
      ],
      vars: {
        loaded: false,
        readyCount: 0,
      },
    };

    const wrapper = mount(AigenBuilder, {
      props: {
        pageSchema: schema,
      },
    });
    try {
      const vm = wrapper.vm as unknown as {
        pageManager: ReturnType<typeof createPageManager>;
        ready: boolean;
      };

      await flushPromises();
      await nextTick();
      await flushPromises();
      await nextTick();

      expect(vm.pageManager.mountMonitor.isAllMounted.value).toBe(true);
      expect(vm.ready).toBe(true);
      expect(wrapper.emitted('ready')).toHaveLength(1);
      expect(vm.pageManager.getVar('readyCount')).toBe(1);
      expect(vm.pageManager.getVar('loaded')).toBe(true);
    } finally {
      wrapper.unmount();
    }
  });

  it('waits for async mounted nodes to resolve before firing aigenReady once', async () => {
    const asyncType = 'test-async-ready-widget';
    let resolveAsync!: () => void;
    const asyncComponent = defineComponent({
      name: 'TestAsyncReadyWidget',
      setup() {
        return () => h('div', { class: 'async-widget' }, 'loaded');
      },
    });

    pluginManager.component.add(
      asyncType,
      () =>
        new Promise((resolve) => {
          resolveAsync = () => resolve({ default: asyncComponent });
        }),
    );

    const schema: PageSchema = {
      methods: {
        initAsync: {
          type: 'JSFunction',
          value: `function initAsync() {
            this.vars.asyncReadyCount = (this.vars.asyncReadyCount || 0) + 1;
          }`,
        },
      },
      schemas: [
        {
          id: 'async_root',
          label: '页面',
          on: {
            aigenReady: [{ methodName: 'initAsync', type: 'custom' }],
          },
          props: {},
          type: 'page',
          children: [
            {
              id: 'async_widget',
              label: '异步组件',
              props: {},
              type: asyncType,
            },
            {
              id: 'closed_modal',
              label: '弹窗',
              props: { title: '关闭弹窗' },
              type: 'modal',
              children: [
                {
                  id: 'unmounted_modal_input',
                  input: true,
                  label: '未挂载输入框',
                  props: {},
                  type: 'input',
                },
              ],
            },
          ],
        },
      ],
      vars: {
        asyncReadyCount: 0,
      },
    };

    const wrapper = mount(AigenBuilder, {
      props: {
        pageSchema: schema,
      },
    });
    try {
      const vm = wrapper.vm as unknown as {
        pageManager: ReturnType<typeof createPageManager>;
        ready: boolean;
      };

      // Wait until the async widget has pushed its id into mountMonitor
      for (let i = 0; i < 40; i++) {
        await flushPromises();
        await nextTick();
        if (vm.pageManager.mountMonitor.pendingIds.value.has('async_widget')) {
          break;
        }
        await new Promise((r) => setTimeout(r, 10));
      }

      expect(
        vm.pageManager.mountMonitor.pendingIds.value.has('async_widget'),
      ).toBe(true);
      expect(
        vm.pageManager.mountMonitor.pendingIds.value.has(
          'unmounted_modal_input',
        ),
      ).toBe(false);
      expect(vm.ready).toBe(false);
      expect(vm.pageManager.getVar('asyncReadyCount')).toBe(0);

      resolveAsync();
      await waitForReady(vm);

      expect(vm.ready).toBe(true);
      expect(wrapper.emitted('ready')).toHaveLength(1);
      expect(vm.pageManager.getVar('asyncReadyCount')).toBe(1);
    } finally {
      wrapper.unmount();
    }
  });
});
