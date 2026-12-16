import { mount } from '@vue/test-utils';
import { computed, nextTick, reactive } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化触发 useFormSchema 未定义
import { createPageManager, pluginManager } from '@aigen-designer/manager';
import { afterEach, describe, expect, it, vi } from 'vitest';
// eslint-disable-next-line perfectionist/sort-imports
import {
  CANVAS_DRAG_KEY,
  DESIGNER_CONTEXT_KEY,
  LINK_MODE_KEY,
  PAGE_MANAGER_KEY,
  useStore,
} from '@aigen-designer/hooks';

import { useDesigner } from '../../../hooks/useDesigner';
import PreviewWidgets from './previewWidgets.vue';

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

describe('previewWidgets 选中高亮合成层定位与切换优化', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('点选切换组件时移除 transition-all、当帧立即使用 translate3d 定位并交替触发 80ms 轻量淡显', async () => {
    pluginManager.component.register({
      component: { render: () => null },
      defaultSchema: { id: '', label: '输入框', props: {}, type: 'input' },
    } as any);
    pluginManager.component.register({
      component: { render: () => null },
      defaultSchema: { id: '', label: '数据表格', props: {}, type: 'table' },
    } as any);

    const { canvasScale, disabledZoom } = useStore();
    canvasScale.value = 1;
    disabledZoom.value = false;

    const pageManager = createPageManager();
    const editRangeEl = document.createElement('div');
    editRangeEl.getBoundingClientRect = () => makeRect(100, 50, 800, 600);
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
    document.body.append(editRangeEl);

    const elA = document.createElement('div');
    elA.getBoundingClientRect = () => makeRect(120, 80, 200, 32);
    const elB = document.createElement('div');
    elB.getBoundingClientRect = () => makeRect(140, 220, 480, 260);
    editRangeEl.append(elA);
    editRangeEl.append(elB);

    pageManager.addComponentInstance('node_a_formItem', {
      vnode: { el: elA },
    } as any);
    pageManager.addComponentInstance('node_a', { vnode: { el: elA } } as any);
    pageManager.addComponentInstance('node_b', { vnode: { el: elB } } as any);

    const nodeA = { id: 'node_a', props: {}, type: 'input' };
    const nodeB = { id: 'node_b', props: {}, type: 'table' };
    const state = reactive<{
      disabledHover: boolean;
      hoverNode: any;
      matched: any[];
      selectedNode: any;
    }>({
      disabledHover: false,
      hoverNode: null,
      matched: [nodeA],
      selectedNode: nodeA,
    });

    // 若仍靠异步 rAF 才能刷新选框，则断言会失败，用于验证点击当帧即时更新
    const rafSpy = vi.fn(() => 1);
    vi.stubGlobal('requestAnimationFrame', rafSpy);

    const wrapper = mount(PreviewWidgets, {
      global: {
        provide: {
          [CANVAS_DRAG_KEY as symbol]: {
            dragState: reactive({ isDragging: false }),
            lineState: reactive({ id: null, position: null }),
          },
          [DESIGNER_CONTEXT_KEY as symbol]: {
            handleDelete: vi.fn(),
            handleDuplicate: vi.fn(),
            pageSchema: reactive({
              schemas: [{ id: 'root', type: 'page', children: [nodeA, nodeB] }],
            }),
            props: {},
            setSelectedNode: vi.fn((node: any) => {
              state.selectedNode = node;
            }),
            state,
          },
          [LINK_MODE_KEY as symbol]: {
            isActive: computed(() => false),
          },
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
        stubs: {
          AigenIcon: { props: ['name'], template: '<span />' },
        },
      },
    });

    (wrapper.vm as any).handleInit(editRangeEl);
    await nextTick();

    const selector = wrapper.find('.aigen-selected-widget')
      .element as HTMLElement;
    expect(selector.classList.contains('transition-all')).toBe(false);
    expect(selector.style.width).toBe('200px');
    expect(selector.style.height).toBe('32px');
    expect(selector.style.transform).toBe('translate3d(20px, 30px, 0)');

    const hadFlashA = selector.classList.contains('is-flash-a');
    rafSpy.mockClear();

    // 切换选中 nodeB：同帧即刻完成 translate3d + 尺寸写入且切换闪烁奇偶类名
    state.selectedNode = nodeB;
    state.matched = [{ id: 'root' }, nodeB];
    await nextTick();

    expect(selector.classList.contains('transition-all')).toBe(false);
    expect(selector.style.width).toBe('480px');
    expect(selector.style.height).toBe('260px');
    expect(selector.style.transform).toBe('translate3d(40px, 170px, 0)');
    expect(selector.classList.contains('is-flash-a')).toBe(!hadFlashA);
    expect(selector.classList.contains('is-flash-b')).toBe(hadFlashA);

    wrapper.unmount();
  });

  it('useDesigner setSelectedNode 单遍遍历正确选中并处理锁定组件回退', () => {
    const lockedChild = {
      id: 'locked_child',
      props: {},
      status: { lock: true },
      type: 'input',
    };
    const container = {
      id: 'box_1',
      props: {},
      type: 'card',
      children: [lockedChild],
    };
    const { setSelectedNode, state } = useDesigner(
      {
        defaultSchema: {
          schemas: [
            {
              id: 'root',
              props: {},
              type: 'page',
              children: [container],
            },
          ],
          script: '',
        },
      },
      vi.fn(),
    );

    // 通过仅含 id 的轻量参数选中普通节点
    setSelectedNode({ id: 'box_1', type: 'card' });
    expect(state.selectedNode?.id).toBe('box_1');
    expect(state.matched.map((item) => item.id)).toEqual(['root', 'box_1']);

    // 选中锁定子节点时沿着同一 matched 链回退到父级未锁定节点
    setSelectedNode({ id: 'locked_child', type: 'input' });
    expect(state.selectedNode?.id).toBe('box_1');
    expect(state.matched.map((item) => item.id)).toEqual(['root', 'box_1']);
  });
});
