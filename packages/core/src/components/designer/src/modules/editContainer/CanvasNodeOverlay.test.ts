import { mount } from '@vue/test-utils';
import { computed, nextTick, reactive } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化问题
import { createPageManager } from '@aigen-designer/manager';
import { afterEach, describe, expect, it, vi } from 'vitest';
// eslint-disable-next-line perfectionist/sort-imports
import {
  createCanvasModalContext,
  DESIGN_CANVAS_MODAL_KEY,
  DESIGNER_CONTEXT_KEY,
  LINK_MODE_KEY,
  PAGE_MANAGER_KEY,
  useStore,
} from '@aigen-designer/hooks';

import CanvasNodeOverlay from './CanvasNodeOverlay.vue';

function makeRect(left: number, top: number, width: number, height: number) {
  return {
    bottom: top + height,
    height,
    left,
    right: left + width,
    top,
    width,
    x: left,
    y: top,
  } as DOMRect;
}

describe('CanvasNodeOverlay 内部滚动与实时缩放同步', () => {
  afterEach(() => {
    useStore().showEventBadges.value = false;
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('默认 showEventBadges=false 时画布零事件角标，但关联模式仍正常渲染触发源与目标高亮', async () => {
    const { canvasScale, disabledZoom, showEventBadges } = useStore();
    canvasScale.value = 1;
    disabledZoom.value = true;
    showEventBadges.value = false;

    const rafCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const flushRaf = () => {
      const pending = rafCallbacks.splice(0, rafCallbacks.length);
      for (const cb of pending) cb(0);
    };

    const editRangeEl = document.createElement('div');
    editRangeEl.getBoundingClientRect = () => makeRect(0, 0, 1000, 600);
    Object.defineProperty(editRangeEl, 'offsetWidth', {
      configurable: true,
      get: () => 1000,
    });
    Object.defineProperty(editRangeEl, 'scrollTop', {
      configurable: true,
      value: 0,
      writable: true,
    });
    Object.defineProperty(editRangeEl, 'scrollLeft', {
      configurable: true,
      value: 0,
      writable: true,
    });

    const srcEl = document.createElement('button');
    srcEl.dataset.aigenId = 'src_btn';
    srcEl.getBoundingClientRect = () => makeRect(20, 40, 80, 32);

    const tgtEl = document.createElement('input');
    tgtEl.dataset.aigenId = 'tgt_input';
    tgtEl.getBoundingClientRect = () => makeRect(140, 40, 120, 32);

    editRangeEl.append(srcEl, tgtEl);
    document.body.append(editRangeEl);

    const srcSchema = {
      id: 'src_btn',
      on: { click: [{ type: 'custom' }] },
      props: {},
      type: 'button',
    };
    const tgtSchema = {
      id: 'tgt_input',
      props: {},
      type: 'input',
    };

    const linkState = reactive<{
      active: boolean;
      source: any;
      target: any;
    }>({
      active: false,
      source: null,
      target: null,
    });

    const wrapper = mount(CanvasNodeOverlay, {
      attachTo: editRangeEl,
      global: {
        provide: {
          [DESIGNER_CONTEXT_KEY as symbol]: {
            pageSchema: reactive({
              methods: {},
              reactiveRules: [],
              schemas: [
                { id: 'root', type: 'page', children: [srcSchema, tgtSchema] },
              ],
            }),
          },
          [LINK_MODE_KEY as symbol]: {
            isActive: computed(() => linkState.active),
            source: computed(() => linkState.source),
            target: computed(() => linkState.target),
          },
          [PAGE_MANAGER_KEY as symbol]: createPageManager(),
        },
        stubs: {
          AigenIcon: { template: '<span />' },
          EventBadge: { template: '<div class="stub-badge" />' },
        },
      },
      props: {
        containerRef: editRangeEl,
      },
    });

    await nextTick();
    flushRaf();
    await nextTick();

    // 默认静默态：画布无任何角标与高亮框
    expect(wrapper.findAll('.stub-badge')).toHaveLength(0);
    expect(wrapper.findAll('.aigen-overlay-node-box')).toHaveLength(0);

    // 激活关联模式：正常渲染触发源与目标高亮框，且不显示事件角标
    linkState.active = true;
    linkState.source = srcSchema;
    linkState.target = tgtSchema;
    await nextTick();
    await nextTick();
    flushRaf();
    await nextTick();

    expect(wrapper.findAll('.aigen-node--link-source')).toHaveLength(1);
    expect(wrapper.findAll('.aigen-node--link-target')).toHaveLength(1);
    expect(wrapper.findAll('.stub-badge')).toHaveLength(0);

    wrapper.unmount();
  });

  it('监听内部表格非冒泡 scroll 并使用实时渲染缩放比例同步徽标位置', async () => {
    const { canvasScale, disabledZoom, showEventBadges } = useStore();
    canvasScale.value = 0.5;
    disabledZoom.value = false;
    showEventBadges.value = true;

    const rafCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const flushRaf = () => {
      const pending = rafCallbacks.splice(0, rafCallbacks.length);
      for (const cb of pending) cb(0);
    };

    const canvasContainer = document.createElement('div');
    canvasContainer.id = 'canvasContainer';
    const editRangeEl = document.createElement('div');
    let rangeWidth = 800;
    editRangeEl.getBoundingClientRect = () =>
      makeRect(100, 100, rangeWidth, 600);
    Object.defineProperty(editRangeEl, 'offsetWidth', {
      configurable: true,
      get: () => 1000,
    });
    Object.defineProperty(editRangeEl, 'scrollTop', {
      configurable: true,
      value: 0,
      writable: true,
    });
    Object.defineProperty(editRangeEl, 'scrollLeft', {
      configurable: true,
      value: 0,
      writable: true,
    });

    const tableBody = document.createElement('div');
    const btnEl = document.createElement('button');
    btnEl.dataset.aigenId = 'evt_btn';
    let btnTop = 100 + 240 * 0.8;
    let btnLeft = 100 + 160 * 0.8;
    btnEl.getBoundingClientRect = () => makeRect(btnLeft, btnTop, 80, 24);
    tableBody.append(btnEl);
    editRangeEl.append(tableBody);
    canvasContainer.append(editRangeEl);
    document.body.append(canvasContainer);

    const btnSchema = {
      id: 'evt_btn',
      on: { click: [{ type: 'custom' }] },
      props: {},
      type: 'button',
    };

    const wrapper = mount(CanvasNodeOverlay, {
      attachTo: editRangeEl,
      global: {
        provide: {
          [DESIGNER_CONTEXT_KEY as symbol]: {
            pageSchema: reactive({
              methods: {},
              reactiveRules: [],
              schemas: [{ id: 'root', type: 'page', children: [btnSchema] }],
            }),
          },
          [LINK_MODE_KEY as symbol]: {
            isActive: computed(() => false),
            source: computed(() => null),
            target: computed(() => null),
          },
          [PAGE_MANAGER_KEY as symbol]: createPageManager(),
        },
        stubs: {
          AigenIcon: { template: '<span />' },
          EventBadge: { template: '<div class="stub-badge" />' },
        },
      },
      props: {
        containerRef: editRangeEl,
      },
    });

    await nextTick();
    await nextTick();
    flushRaf();
    await nextTick();

    const getBox = () =>
      wrapper.find('.aigen-overlay-node-box').element as HTMLElement;
    // 实时 scale = 800 / 1000 = 0.8（而非陈旧 canvasScale = 0.5）
    expect(getBox().style.top).toBe('240px');
    expect(getBox().style.left).toBe('160px');

    // 内部表格非冒泡纵向滚动
    btnTop = 100 + 165 * 0.8;
    tableBody.dispatchEvent(new Event('scroll', { bubbles: false }));
    flushRaf();
    await nextTick();
    expect(getBox().style.top).toBe('165px');

    // transitioncancel 同步缩放结束状态
    rangeWidth = 900; // scale = 0.9
    btnTop = 100 + 90; // 100px
    btnLeft = 100 + 180; // 200px
    const cancelEv = new Event('transitioncancel', { bubbles: true });
    Object.defineProperty(cancelEv, 'propertyName', { value: 'transform' });
    canvasContainer.dispatchEvent(cancelEv);
    flushRaf();
    await nextTick();
    expect(getBox().style.top).toBe('100px');
    expect(getBox().style.left).toBe('200px');

    // height 布局过渡动画逐帧跟踪并忽略 opacity 非布局过渡
    rafCallbacks.length = 0;
    const opacityStart = new Event('transitionstart', { bubbles: true });
    Object.defineProperty(opacityStart, 'propertyName', { value: 'opacity' });
    canvasContainer.dispatchEvent(opacityStart);
    expect(rafCallbacks.length).toBe(0);

    const heightStart = new Event('transitionstart', { bubbles: true });
    Object.defineProperty(heightStart, 'propertyName', { value: 'height' });
    btnTop = 100 + 180; // 200px at scale 0.9
    canvasContainer.dispatchEvent(heightStart);
    flushRaf();
    await nextTick();
    expect(getBox().style.top).toBe('200px');

    btnTop = 100 + 270; // 300px at scale 0.9
    flushRaf();
    await nextTick();
    expect(getBox().style.top).toBe('300px');

    const heightEnd = new Event('transitionend', { bubbles: true });
    Object.defineProperty(heightEnd, 'propertyName', { value: 'height' });
    canvasContainer.dispatchEvent(heightEnd);
    flushRaf();
    expect(rafCallbacks.length).toBe(0);

    // SVGElement 位于覆盖层内部时安全忽略，row-gap 触发逐帧跟踪且按单条目超时淘汰
    const overlayRoot = wrapper.find('.aigen-canvas-node-overlay')
      .element as HTMLElement;
    const overlaySvg = document.createElementNS(
      'http://www.w3.org/2000/svg',
      'svg',
    );
    overlayRoot.append(overlaySvg);
    const svgStart = new Event('transitionstart', { bubbles: true });
    Object.defineProperty(svgStart, 'propertyName', { value: 'transform' });
    overlaySvg.dispatchEvent(svgStart);
    expect(rafCallbacks.length).toBe(0);

    let fakeNow = 20_000;
    vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);
    const gapStart = new Event('transitionstart', { bubbles: true });
    Object.defineProperty(gapStart, 'propertyName', { value: 'row-gap' });
    canvasContainer.dispatchEvent(gapStart);
    btnTop = 100 + 360; // 400px at scale 0.9
    flushRaf();
    await nextTick();
    expect(getBox().style.top).toBe('400px');

    fakeNow = 22_100;
    flushRaf();
    expect(rafCallbacks.length).toBe(0);

    wrapper.unmount();
  });

  it('画布设计态弹窗展开时仅渲染栈顶弹窗子树徽标，隐藏被遮挡的背景画布徽标', async () => {
    const { canvasScale, disabledZoom, showEventBadges } = useStore();
    canvasScale.value = 1;
    disabledZoom.value = true;
    showEventBadges.value = true;

    const rafCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const flushRaf = () => {
      const pending = rafCallbacks.splice(0, rafCallbacks.length);
      for (const cb of pending) cb(0);
    };

    const editRangeEl = document.createElement('div');
    editRangeEl.getBoundingClientRect = () => makeRect(0, 0, 1000, 700);
    Object.defineProperty(editRangeEl, 'offsetWidth', {
      configurable: true,
      get: () => 1000,
    });
    Object.defineProperty(editRangeEl, 'scrollTop', {
      configurable: true,
      value: 0,
      writable: true,
    });
    Object.defineProperty(editRangeEl, 'scrollLeft', {
      configurable: true,
      value: 0,
      writable: true,
    });

    const bgBtnEl = document.createElement('button');
    bgBtnEl.dataset.aigenId = 'bg_btn';
    bgBtnEl.getBoundingClientRect = () => makeRect(40, 60, 100, 32);

    const modalBackdropEl = document.createElement('div');
    modalBackdropEl.className = 'aigen-canvas-modal-backdrop';
    modalBackdropEl.dataset.aigenId = 'edit_modal';
    modalBackdropEl.getBoundingClientRect = () => makeRect(0, 0, 1000, 700);

    const modalCardEl = document.createElement('div');
    modalCardEl.dataset.aigenModalCard = '';
    modalCardEl.getBoundingClientRect = () => makeRect(200, 100, 600, 400);

    const modalBtnEl = document.createElement('button');
    modalBtnEl.dataset.aigenId = 'modal_inner_btn';
    modalBtnEl.getBoundingClientRect = () => makeRect(240, 180, 120, 32);

    modalCardEl.append(modalBtnEl);
    modalBackdropEl.append(modalCardEl);
    editRangeEl.append(bgBtnEl, modalBackdropEl);
    document.body.append(editRangeEl);

    const canvasModal = createCanvasModalContext();
    const bgBtnSchema = {
      id: 'bg_btn',
      on: { click: [{ type: 'custom' }] },
      props: {},
      type: 'button',
    };
    const modalBtnSchema = {
      id: 'modal_inner_btn',
      on: { click: [{ type: 'custom' }] },
      props: {},
      type: 'button',
    };
    const modalSchema = {
      id: 'edit_modal',
      on: { ok: [{ type: 'custom' }] },
      props: {},
      type: 'modal',
      children: [modalBtnSchema],
    };

    const wrapper = mount(CanvasNodeOverlay, {
      attachTo: editRangeEl,
      global: {
        provide: {
          [DESIGN_CANVAS_MODAL_KEY as symbol]: canvasModal,
          [DESIGNER_CONTEXT_KEY as symbol]: {
            pageSchema: reactive({
              methods: {},
              reactiveRules: [],
              schemas: [
                {
                  id: 'root',
                  type: 'page',
                  children: [bgBtnSchema, modalSchema],
                },
              ],
            }),
          },
          [LINK_MODE_KEY as symbol]: {
            isActive: computed(() => false),
            source: computed(() => null),
            target: computed(() => null),
          },
          [PAGE_MANAGER_KEY as symbol]: createPageManager(),
        },
        stubs: {
          AigenIcon: { template: '<span />' },
          EventBadge: {
            props: ['schema'],
            template: '<div class="stub-badge" :data-badge-id="schema.id" />',
          },
        },
      },
      props: {
        containerRef: editRangeEl,
      },
    });

    await nextTick();
    await nextTick();
    flushRaf();
    await nextTick();

    // 弹窗未展开：背景按钮徽标可见
    expect(
      wrapper
        .findAll('.stub-badge')
        .map((el) => el.attributes('data-badge-id')),
    ).toContain('bg_btn');

    // 展开弹窗：仅渲染栈顶弹窗及其内部节点徽标，背景按钮徽标被隐藏
    canvasModal.openModal('edit_modal');
    await nextTick();
    await nextTick();
    flushRaf();
    await nextTick();

    const openBadgeIds = wrapper
      .findAll('.stub-badge')
      .map((el) => el.attributes('data-badge-id'));
    expect(openBadgeIds).not.toContain('bg_btn');
    expect(openBadgeIds).toContain('edit_modal');
    expect(openBadgeIds).toContain('modal_inner_btn');

    // 关闭弹窗后恢复背景画布徽标
    canvasModal.closeModal('edit_modal');
    await nextTick();
    await nextTick();
    flushRaf();
    await nextTick();

    const closedBadgeIds = wrapper
      .findAll('.stub-badge')
      .map((el) => el.attributes('data-badge-id'));
    expect(closedBadgeIds).toContain('bg_btn');

    wrapper.unmount();
  });

  it('Audit P1#7：开启透视时跳过当前选中节点避免与选中操作条双徽标叠加', async () => {
    const { canvasScale, disabledZoom, showEventBadges } = useStore();
    canvasScale.value = 1;
    disabledZoom.value = true;
    showEventBadges.value = true;

    const rafCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const flushRaf = () => {
      const pending = rafCallbacks.splice(0, rafCallbacks.length);
      for (const cb of pending) cb(0);
    };

    const editRangeEl = document.createElement('div');
    editRangeEl.getBoundingClientRect = () => makeRect(0, 0, 1000, 600);
    Object.defineProperty(editRangeEl, 'offsetWidth', {
      configurable: true,
      get: () => 1000,
    });
    Object.defineProperty(editRangeEl, 'scrollTop', {
      configurable: true,
      value: 0,
      writable: true,
    });
    Object.defineProperty(editRangeEl, 'scrollLeft', {
      configurable: true,
      value: 0,
      writable: true,
    });

    const btn1 = document.createElement('button');
    btn1.dataset.aigenId = 'btn_selected';
    btn1.getBoundingClientRect = () => makeRect(20, 20, 80, 32);

    const btn2 = document.createElement('button');
    btn2.dataset.aigenId = 'btn_other';
    btn2.getBoundingClientRect = () => makeRect(120, 20, 80, 32);

    editRangeEl.append(btn1, btn2);
    document.body.append(editRangeEl);

    const selectedSchema = {
      id: 'btn_selected',
      on: { click: [{ type: 'custom' }] },
      props: {},
      type: 'button',
    };
    const otherSchema = {
      id: 'btn_other',
      on: { click: [{ type: 'custom' }] },
      props: {},
      type: 'button',
    };
    const designerState = reactive<{ selectedNode: any }>({
      selectedNode: selectedSchema,
    });

    const wrapper = mount(CanvasNodeOverlay, {
      attachTo: editRangeEl,
      global: {
        provide: {
          [DESIGNER_CONTEXT_KEY as symbol]: {
            pageSchema: reactive({
              methods: {},
              reactiveRules: [],
              schemas: [
                {
                  id: 'root',
                  type: 'page',
                  children: [selectedSchema, otherSchema],
                },
              ],
            }),
            state: designerState,
          },
          [LINK_MODE_KEY as symbol]: {
            isActive: computed(() => false),
            source: computed(() => null),
            target: computed(() => null),
          },
          [PAGE_MANAGER_KEY as symbol]: createPageManager(),
        },
        stubs: {
          AigenIcon: { template: '<span />' },
          EventBadge: {
            props: ['schema'],
            template: '<div class="stub-badge" :data-badge-id="schema.id" />',
          },
        },
      },
      props: {
        containerRef: editRangeEl,
      },
    });

    await nextTick();
    await nextTick();
    flushRaf();
    await nextTick();

    const badgeIds = wrapper
      .findAll('.stub-badge')
      .map((el) => el.attributes('data-badge-id'));
    expect(badgeIds).not.toContain('btn_selected');
    expect(badgeIds).toContain('btn_other');

    // 取消选中后，btn_selected 恢复在透视层显示
    designerState.selectedNode = null;
    await nextTick();
    await nextTick();
    flushRaf();
    await nextTick();

    const nextBadgeIds = wrapper
      .findAll('.stub-badge')
      .map((el) => el.attributes('data-badge-id'));
    expect(nextBadgeIds).toContain('btn_selected');
    expect(nextBadgeIds).toContain('btn_other');

    wrapper.unmount();
  });
});
