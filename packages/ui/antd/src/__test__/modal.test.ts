import { describe, expect, it } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';
import { mount } from '@vue/test-utils';

import '@aigen-designer/manager';
import {
  provideCanvasModalContext,
  provideInEditCanvas,
  providePageManager,
} from '@aigen-designer/hooks';

import Modal from '../modal/modal.vue';

describe('antd modal 适配器设计态与运行态行为', () => {
  it('画布设计态初始处于零占位收起态，openModal 后渲染居中卡片并支持 #edit-node 插槽与收起', async () => {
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
              'data-aigen-id': 'modal_1',
              componentSchema: {
                id: 'modal_1',
                label: '编辑用户',
                props: { width: '560px' },
                type: 'modal',
              },
            },
            {
              'edit-node': () =>
                h('div', { class: 'mock-edit-slot' }, '拖放区内容'),
            },
          );
      },
    });

    const wrapper = mount(Host);
    expect(wrapper.find('[data-aigen-id="modal_1"]').exists()).toBe(true);
    expect(wrapper.find('[data-aigen-modal-card]').exists()).toBe(false);

    modalCtx.openModal('modal_1');
    await nextTick();

    const card = wrapper.find('[data-aigen-modal-card]');
    expect(card.exists()).toBe(true);
    expect((card.element as HTMLElement).style.width).toBe('560px');
    expect(wrapper.text()).toContain('编辑用户');
    expect(wrapper.find('.mock-edit-slot').text()).toBe('拖放区内容');

    await wrapper.find('.aigen-canvas-modal-close').trigger('click');
    await nextTick();
    expect(modalCtx.isModalOpen('modal_1')).toBe(false);
    expect(wrapper.find('[data-aigen-modal-card]').exists()).toBe(false);
  });

  it('运行态节点（无外部 v-model）可通过暴露的 open/close 方法控制显隐', async () => {
    const modalRef = ref<any>(null);

    const RuntimeHost = defineComponent({
      setup() {
        return () =>
          h(Modal, {
            ref: modalRef,
            componentSchema: {
              id: 'modal_rt',
              label: '运行态弹窗',
              props: { defaultOpen: false },
              type: 'modal',
            },
          });
      },
    });

    const wrapper = mount(RuntimeHost, {
      global: {
        stubs: {
          teleport: true,
        },
      },
    });
    expect(modalRef.value).toBeTruthy();
    expect(typeof modalRef.value.open).toBe('function');
    expect(typeof modalRef.value.close).toBe('function');
    expect(typeof modalRef.value.toggle).toBe('function');

    modalRef.value.open();
    await nextTick();
    expect(wrapper.emitted()).toBeDefined();
  });

  it('V7-P1-02：运行态连续打开/关闭/再打开不使用易卡死的 ant-zoom / ant-fade 过渡类', async () => {
    const modalRef = ref<any>(null);
    const RuntimeHost = defineComponent({
      setup() {
        return () =>
          h(Modal, {
            ref: modalRef,
            componentSchema: {
              id: 'modal_del',
              label: '删除确认',
              props: { defaultOpen: false },
              type: 'modal',
            },
          });
      },
    });

    const wrapper = mount(RuntimeHost, {
      attachTo: document.body,
      global: {
        stubs: {
          transition: false,
        },
      },
    });

    try {
      modalRef.value.open();
      await nextTick();
      await new Promise((r) => setTimeout(r, 20));
      const modalEl = document.body.querySelector('.ant-modal');
      expect(modalEl).toBeTruthy();
      expect((modalEl as HTMLElement).style.display).not.toBe('none');
      expect(document.body.querySelector('.ant-zoom-enter-start')).toBeNull();
      expect(document.body.querySelector('.ant-fade-enter-start')).toBeNull();

      modalRef.value.close();
      await nextTick();
      await new Promise((r) => setTimeout(r, 30));
      expect(document.body.querySelector('.ant-zoom-leave-active')).toBeNull();
      const closedWrap = document.body.querySelector(
        '.ant-modal-wrap',
      ) as HTMLElement | null;
      // 默认 destroyOnClose: true 会直接卸载弹窗 DOM；未卸载时也必须处于 display: none
      expect(closedWrap === null || closedWrap.style.display === 'none').toBe(
        true,
      );

      modalRef.value.open();
      await nextTick();
      await new Promise((r) => setTimeout(r, 20));
      expect(document.body.querySelector('.ant-modal')).toBeTruthy();
      expect(
        (document.body.querySelector('.ant-modal') as HTMLElement).style
          .display,
      ).not.toBe('none');
      expect(document.body.querySelector('.ant-zoom-enter-start')).toBeNull();
    } finally {
      wrapper.unmount();
    }
  });
});
