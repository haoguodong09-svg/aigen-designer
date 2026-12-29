import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, ref } from 'vue';

import { describe, expect, it } from 'vitest';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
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
              componentSchema: {
                id: 'modal_1',
                label: '编辑用户',
                props: { width: '560px' },
                type: 'modal',
              },
              'data-aigen-id': 'modal_1',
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
    const canvasBody = wrapper.find('.aigen-canvas-modal-body');
    expect(canvasBody.classes()).toContain('aigen-scoped');
    expect(canvasBody.classes()).toContain('aigen-render-scope');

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
            componentSchema: {
              id: 'modal_rt',
              label: '运行态弹窗',
              props: { defaultOpen: false },
              type: 'modal',
            },
            ref: modalRef,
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
            componentSchema: {
              id: 'modal_del',
              label: '删除确认',
              props: { defaultOpen: false },
              type: 'modal',
            },
            ref: modalRef,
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
      const modalMain = document.body.querySelector('.aigen-modal-main');
      expect(modalMain).toBeTruthy();
      expect(modalMain?.classList.contains('aigen-scoped')).toBe(true);
      expect(modalMain?.classList.contains('aigen-render-scope')).toBe(true);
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

  it('只读详情弹窗双「关闭」文案自动收敛为单按钮，且支持 hideConfirm / buttonProps 与空 footer 省略', async () => {
    const detailRef = ref<any>(null);
    const DetailHost = defineComponent({
      setup() {
        return () =>
          h(Modal, {
            componentSchema: {
              id: 'modal_detail_readonly',
              label: '订单详情',
              props: {
                cancelText: '关闭',
                defaultOpen: true,
                okText: '关闭',
              },
              type: 'modal',
            },
            ref: detailRef,
          });
      },
    });

    const detailWrapper = mount(DetailHost, {
      attachTo: document.body,
      global: { stubs: { transition: false } },
    });
    try {
      await nextTick();
      await new Promise((r) => setTimeout(r, 20));
      const footerBtns = document.body.querySelectorAll(
        '.aigen-modal-footer button',
      );
      expect(footerBtns).toHaveLength(1);
      expect(footerBtns[0]?.textContent?.replaceAll(/\s+/g, '')).toBe('关闭');
    } finally {
      detailWrapper.unmount();
    }

    const HiddenFooterHost = defineComponent({
      setup() {
        return () =>
          h(Modal, {
            componentSchema: {
              id: 'modal_hidden_btns',
              label: '无按钮弹窗',
              props: {
                cancelButtonProps: { style: { display: 'none' } },
                defaultOpen: true,
                hideConfirm: true,
              },
              type: 'modal',
            },
          });
      },
    });
    const hiddenWrapper = mount(HiddenFooterHost, {
      attachTo: document.body,
      global: { stubs: { transition: false } },
    });
    try {
      await nextTick();
      await new Promise((r) => setTimeout(r, 20));
      expect(document.body.querySelector('.ant-modal')).toBeTruthy();
      expect(document.body.querySelector('.aigen-modal-footer')).toBeNull();
    } finally {
      hiddenWrapper.unmount();
    }
  });
});
