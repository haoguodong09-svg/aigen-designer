import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, reactive } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import { createPluginManager, pluginManager } from '@aigen-designer/manager';
import { afterEach, describe, expect, it, vi } from 'vitest';
// eslint-disable-next-line perfectionist/sort-imports
import {
  createLinkMode,
  DESIGNER_CONTEXT_KEY,
  LINK_MODE_KEY,
} from '@aigen-designer/hooks';

import RightSidebar from '../rightSidebar/index.vue';
import QuickLinkPopover from './QuickLinkPopover.vue';

function createMockDesigner(schemas: any[] = []) {
  const pageSchema = reactive({
    reactiveRules: [] as any[],
    schemas,
    script: '',
  });
  const state = reactive({
    hoverNode: null as any,
    matched: [] as any[],
    selectedNode: null as any,
  });
  return {
    pageSchema,
    revoke: {
      push: vi.fn(),
    },
    setSelectedNode: vi.fn((node: any) => {
      state.selectedNode = node;
    }),
    state,
  };
}

describe('关联模式与右侧栏修复回归测试（R1 / R2 / R4）', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('r1: createPluginManager().panel 暴露 activeRightSidebarId、rightSidebarActivateNonce 与 setActiveRightSidebar', () => {
    const pm = createPluginManager();
    expect(pm.panel.activeRightSidebarId.value).toBe('attribute_view');
    expect(pm.panel.rightSidebarActivateNonce.value).toBe(0);
    expect(typeof pm.panel.setActiveRightSidebar).toBe('function');

    pm.panel.setActiveRightSidebar('event_view');
    expect(pm.panel.activeRightSidebarId.value).toBe('event_view');
    expect(pm.panel.rightSidebarActivateNonce.value).toBe(1);

    pm.panel.setActiveRightSidebar('event_view');
    expect(pm.panel.rightSidebarActivateNonce.value).toBe(2);
  });

  it('r1: RightSidebar 在面板收起后重复跳转到同一 ID 仍能重新展开', async () => {
    const AttrComp = defineComponent({
      name: 'MockAttrView',
      render: () => h('div', { class: 'mock-attr-view' }, 'attr'),
    });
    const EventComp = defineComponent({
      name: 'MockEventView',
      render: () => h('div', { class: 'mock-event-view' }, 'event'),
    });

    pluginManager.panel.registerRightSidebar({
      component: AttrComp,
      id: 'attribute_view',
      sort: 1,
      title: '属性',
    });
    pluginManager.panel.registerRightSidebar({
      component: EventComp,
      id: 'event_view',
      sort: 2,
      title: '行为',
    });
    pluginManager.panel.setActiveRightSidebar('attribute_view');

    const wrapper = mount(RightSidebar, {
      global: {
        stubs: {
          AigenIcon: { template: '<span />' },
          AigenTooltip: { template: '<div><slot /></div>' },
        },
      },
    });
    await nextTick();

    expect(wrapper.find('.aigen-right-sidebar-title').text()).toBe('属性');
    expect(wrapper.find('.aigen-right-sidebar').classes()).not.toContain(
      'hide',
    );

    // 外部切换到行为面板
    pluginManager.panel.setActiveRightSidebar('event_view');
    await nextTick();
    expect(wrapper.find('.aigen-right-sidebar-title').text()).toBe('行为');
    expect(wrapper.find('.aigen-right-sidebar').classes()).not.toContain(
      'hide',
    );

    // 点击收起按钮隐藏面板
    await wrapper.find('button[title="收起面板"]').trigger('click');
    await nextTick();
    expect(wrapper.find('.aigen-right-sidebar').classes()).toContain('hide');

    // 再次跳转到同一 ID（event_view），应重新展开
    pluginManager.panel.setActiveRightSidebar('event_view');
    await nextTick();
    expect(wrapper.find('.aigen-right-sidebar').classes()).not.toContain(
      'hide',
    );
    expect(wrapper.find('.aigen-right-sidebar-title').text()).toBe('行为');

    wrapper.unmount();
  });

  it('r4: QuickLinkPopover 读取 props.options 展示 select 快捷预设胶囊', async () => {
    const selectSource = {
      field: 'status',
      id: 'select_1',
      input: true,
      label: '状态',
      props: {
        options: [
          { label: '已通过', value: 'approved' },
          { label: '已拒绝', value: 'rejected' },
        ],
      },
      type: 'select',
    };
    const inputTarget = {
      field: 'reason',
      id: 'input_1',
      input: true,
      label: '原因',
      props: {},
      type: 'input',
    };

    const designer = createMockDesigner([selectSource, inputTarget]);
    const linkMode = createLinkMode();
    linkMode.enter();
    linkMode.pick(selectSource as any);
    linkMode.pick(inputTarget as any);

    const wrapper = mount(QuickLinkPopover, {
      global: {
        provide: {
          [DESIGNER_CONTEXT_KEY as symbol]: designer,
          [LINK_MODE_KEY as symbol]: linkMode,
        },
        stubs: {
          AigenIcon: { template: '<span />' },
          Teleport: true,
        },
      },
    });
    await nextTick();

    const presetTexts = wrapper
      .findAll('.aigen-preset-pill')
      .map((el) => el.text());
    expect(presetTexts).toContain('选「已通过」时显示');
    expect(presetTexts).toContain('选「已通过」时必填');
    expect(presetTexts).toContain('选「已拒绝」时显示');
    expect(presetTexts).toContain('选「已拒绝」时必填');

    wrapper.unmount();
  });

  it('r2: 点击「高级抽屉…」退出关联模式后仍保留抽屉，异步加载完成后自动打开并预填目标与方法', async () => {
    const handleOpenSpy = vi.fn();
    let resolveDrawer!: (comp: any) => void;

    const RealDrawer = defineComponent({
      emits: ['add'],
      name: 'MockRealActionDrawer',
      setup(_props, { emit, expose }) {
        expose({
          handleOpen: (options?: any) => {
            handleOpenSpy(options);
          },
          triggerAdd: (action: any) => {
            emit('add', action);
          },
        });
        return () =>
          h('div', { class: 'mock-real-action-drawer' }, [
            h(
              'button',
              {
                class: 'mock-drawer-save-btn',
                onClick: () =>
                  emit('add', {
                    componentId: 'input_2',
                    enabled: true,
                    methodName: 'focus',
                    type: 'component',
                  }),
              },
              'save',
            ),
          ]);
      },
    });

    pluginManager.component.add(
      'aigenActionDrawer',
      () =>
        new Promise((resolve) => {
          resolveDrawer = resolve;
        }),
      999,
    );

    const btnSource = reactive<any>({
      id: 'btn_1',
      input: false,
      label: '提交按钮',
      props: {},
      type: 'button',
    });
    const inputTarget = reactive<any>({
      field: 'name',
      id: 'input_2',
      input: true,
      label: '姓名',
      props: {},
      type: 'input',
    });

    const designer = createMockDesigner([btnSource, inputTarget]);
    const linkMode = createLinkMode();
    linkMode.enter();
    linkMode.pick(btnSource);
    linkMode.pick(inputTarget);

    const wrapper = mount(QuickLinkPopover, {
      global: {
        provide: {
          [DESIGNER_CONTEXT_KEY as symbol]: designer,
          [LINK_MODE_KEY as symbol]: linkMode,
        },
        stubs: {
          AigenIcon: { template: '<span />' },
          Teleport: true,
        },
      },
    });
    await nextTick();

    // 按钮为源默认处于 method 模式，找到「高级抽屉…」按钮并点击
    const drawerBtn = wrapper
      .findAll('button')
      .find((b) => b.text().includes('高级抽屉'));
    expect(drawerBtn).toBeDefined();
    if (!drawerBtn) {
      throw new Error('未找到高级抽屉按钮');
    }

    await drawerBtn.trigger('click');
    await nextTick();

    // 气泡已因 linkMode.exit() 关闭，但抽屉不应被卸载
    expect(linkMode.isActive.value).toBe(false);
    expect(wrapper.find('.aigen-quick-link-popover').exists()).toBe(false);
    expect(handleOpenSpy).not.toHaveBeenCalled();

    // 模拟异步组件加载完成
    resolveDrawer({ default: RealDrawer });
    await flushPromises();
    await nextTick();

    expect(wrapper.find('.mock-real-action-drawer').exists()).toBe(true);
    expect(handleOpenSpy).toHaveBeenCalledTimes(1);
    expect(handleOpenSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        componentId: 'input_2',
      }),
    );

    // 模拟在抽屉中保存动作，应正确写入源节点 on
    await wrapper.find('.mock-drawer-save-btn').trigger('click');
    await nextTick();

    expect(btnSource.on?.click).toHaveLength(1);
    expect(btnSource.on.click[0].componentId).toBe('input_2');
    expect(btnSource.on.click[0].methodName).toBe('focus');

    wrapper.unmount();
  });
});
