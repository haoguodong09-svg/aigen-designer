import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, ref } from 'vue';

import { ElDialog } from 'element-plus';
import { describe, expect, it, vi } from 'vitest';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import Modal from '../modal/modal.vue';
// eslint-disable-next-line perfectionist/sort-imports
import {
  provideCanvasModalContext,
  provideInEditCanvas,
  providePageManager,
} from '@aigen-designer/hooks';

import '@aigen-designer/manager';

describe('elementPlus modal 适配器设计态、运行态与底部按钮归一化', () => {
  it('画布设计态初始收起，openModal 后渲染卡片并支持 title 插槽回退与双关闭去重', async () => {
    const isInteractiveMode = ref(false);
    let modalCtx!: ReturnType<typeof provideCanvasModalContext>;

    const Host = defineComponent({
      setup() {
        modalCtx = provideCanvasModalContext();
        provideInEditCanvas(true);
        providePageManager({ isInteractiveMode } as any);

        return () =>
          h(
            Modal,
            {
              componentSchema: {
                id: 'ep_modal_detail',
                label: '订单详情',
                props: {
                  cancelText: '关闭',
                  okText: '关闭',
                  width: '600px',
                },
                type: 'modal',
              },
              'data-aigen-id': 'ep_modal_detail',
            },
            {
              'edit-node': () =>
                h('div', { class: 'mock-edit-slot' }, '详情内容'),
              title: () =>
                h('span', { class: 'fallback-title-slot' }, '自定义标题'),
            },
          );
      },
    });

    const wrapper = mount(Host);
    expect(wrapper.find('[data-aigen-modal-card]').exists()).toBe(false);

    modalCtx.openModal('ep_modal_detail');
    await nextTick();

    const card = wrapper.find('[data-aigen-modal-card]');
    expect(card.exists()).toBe(true);
    expect((card.element as HTMLElement).style.width).toBe('600px');
    expect(wrapper.find('.fallback-title-slot').text()).toBe('自定义标题');
    const canvasBody = wrapper.find('.aigen-canvas-modal-body');
    expect(canvasBody.classes()).toContain('aigen-scoped');
    expect(canvasBody.classes()).toContain('aigen-render-scope');

    // 详情弹窗 okText === cancelText === '关闭' 且无 on.ok，自动收敛为单个关闭按钮
    const footerButtons = wrapper.findAll('.aigen-el-modal-footer button');
    expect(footerButtons).toHaveLength(1);
    expect(footerButtons[0].text()).toBe('关闭');

    await wrapper.find('.aigen-canvas-modal-close').trigger('click');
    await nextTick();
    expect(modalCtx.isModalOpen('ep_modal_detail')).toBe(false);
    wrapper.unmount();
  });

  it('运行态支持 hideConfirm / hideCancel / okButtonProps 隐藏与空 footer 省略，不向 ElDialog 透传控制属性', async () => {
    const wrapper = mount(Modal, {
      attachTo: document.body,
      props: {
        componentSchema: {
          id: 'ep_modal_hide',
          label: '只读预览',
          props: {
            defaultOpen: true,
            hideCancel: true,
            hideConfirm: true,
          },
          type: 'modal',
        },
      },
    });
    await nextTick();
    await nextTick();

    const dialog = wrapper.findComponent(ElDialog);
    expect(dialog.exists()).toBe(true);
    expect(dialog.attributes('hideconfirm')).toBeUndefined();
    expect(dialog.attributes('hidecancel')).toBeUndefined();
    const runtimeDialog = document.body.querySelector(
      '.aigen-el-modal-runtime',
    );
    expect(runtimeDialog).toBeTruthy();
    expect(runtimeDialog?.classList.contains('aigen-scoped')).toBe(true);
    expect(runtimeDialog?.classList.contains('aigen-render-scope')).toBe(true);
    expect(document.body.querySelector('.aigen-el-modal-footer')).toBeNull();

    wrapper.unmount();
  });

  it('设计器内置弹窗壳为 ElDialog 附加 aigen-el-modal、aigen-scoped 与 aigen-render-scope 作用域类', async () => {
    const wrapper = mount(Modal, {
      attachTo: document.body,
      props: {
        modelValue: true,
      },
    });
    await nextTick();
    await nextTick();

    const shellDialog = document.body.querySelector('.aigen-el-modal');
    expect(shellDialog).toBeTruthy();
    expect(shellDialog?.classList.contains('aigen-scoped')).toBe(true);
    expect(shellDialog?.classList.contains('aigen-render-scope')).toBe(true);

    wrapper.unmount();
  });

  it('运行态可配置 destroyOnClose，交互演练态使用 teleportContainer 作为 append-to，并在 @closed 时派发 afterClose', async () => {
    const isInteractiveMode = ref(true);
    const onAfterClose = vi.fn();
    const container = document.createElement('div');
    container.className = 'mock-edit-range';
    document.body.append(container);

    const Host = defineComponent({
      setup() {
        const modalCtx = provideCanvasModalContext();
        modalCtx.setTeleportContainer(container);
        provideInEditCanvas(true);
        providePageManager({ isInteractiveMode } as any);

        return () =>
          h(Modal, {
            componentSchema: {
              id: 'ep_modal_interactive',
              label: '演练弹窗',
              props: {
                defaultOpen: true,
                destroyOnClose: false,
                okButtonProps: { 'data-ok-btn': 'yes' },
              },
              type: 'modal',
            },
            onAfterClose,
          });
      },
    });

    const wrapper = mount(Host, {
      attachTo: document.body,
    });
    await nextTick();
    await nextTick();

    const dialog = wrapper.findComponent(ElDialog);
    expect(dialog.props('destroyOnClose')).toBe(false);
    expect(dialog.props('appendTo')).toBe(container);
    expect(dialog.props('appendToBody')).toBe(false);
    expect(container.querySelector('[data-ok-btn="yes"]')).toBeTruthy();

    dialog.vm.$emit('closed');
    await nextTick();
    expect(onAfterClose).toHaveBeenCalledTimes(1);

    wrapper.unmount();
    container.remove();
  });
});
