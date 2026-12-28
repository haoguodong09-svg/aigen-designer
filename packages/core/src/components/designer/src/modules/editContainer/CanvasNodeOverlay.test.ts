import { mount } from '@vue/test-utils';
import { computed, nextTick, reactive } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化问题
import { createPageManager } from '@aigen-designer/manager';
import { afterEach, describe, expect, it, vi } from 'vitest';
// eslint-disable-next-line perfectionist/sort-imports
import {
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
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('监听内部表格非冒泡 scroll 并使用实时渲染缩放比例同步徽标位置', async () => {
    const { canvasScale, disabledZoom } = useStore();
    canvasScale.value = 0.5;
    disabledZoom.value = false;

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
});
