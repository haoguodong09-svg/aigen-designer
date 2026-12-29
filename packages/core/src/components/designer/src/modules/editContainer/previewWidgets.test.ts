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
          methods: {},
          schemas: [
            {
              id: 'root',
              props: {},
              type: 'page',
              children: [container],
            },
          ],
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

  it('顶层直属 root 组件不展示「选择父节点」按钮；嵌套子组件点击后跳过锁定父级选中真实容器并清理悬停', async () => {
    pluginManager.component.register({
      component: { render: () => null },
      defaultSchema: { id: '', label: '输入框', props: {}, type: 'input' },
    } as any);
    pluginManager.component.register({
      component: { render: () => null },
      defaultSchema: { id: '', label: '栅格', props: {}, type: 'row' },
    } as any);
    pluginManager.component.register({
      component: { render: () => null },
      defaultSchema: { id: '', label: '栅格列', props: {}, type: 'col' },
      editConstraints: { locked: true },
    } as any);

    const pageManager = createPageManager();
    const rootNode = { id: 'root', props: {}, type: 'page' };
    const topInput = { id: 'top_input', props: {}, type: 'input' };
    const rowNode = { id: 'row_1', props: {}, type: 'row' };
    const lockedCol = { id: 'col_1', props: {}, type: 'col' };
    const nestedInput = { id: 'nested_input', props: {}, type: 'input' };

    const state = reactive<{
      disabledHover: boolean;
      hoverNode: any;
      matched: any[];
      selectedNode: any;
    }>({
      disabledHover: false,
      hoverNode: topInput,
      matched: [rootNode, topInput],
      selectedNode: topInput,
    });

    const setHoverNode = vi.fn((node?: any) => {
      state.hoverNode = node ?? null;
    });
    const setSelectedNode = vi.fn((node: any) => {
      state.selectedNode = node;
      if (node?.id === 'row_1') {
        state.matched = [rootNode, rowNode];
      }
    });

    const wrapper = mount(PreviewWidgets, {
      global: {
        provide: {
          [CANVAS_DRAG_KEY as symbol]: {
            dragState: reactive({ isDragging: false }),
            lineState: reactive({ id: '', position: '', rect: null }),
          },
          [DESIGNER_CONTEXT_KEY as symbol]: {
            handleDelete: vi.fn(),
            handleDuplicate: vi.fn(),
            pageSchema: reactive({
              schemas: [
                {
                  ...rootNode,
                  children: [
                    topInput,
                    {
                      ...rowNode,
                      children: [
                        {
                          ...lockedCol,
                          children: [nestedInput],
                        },
                      ],
                    },
                  ],
                },
              ],
            }),
            props: { lockDefaultSchemaEdit: false },
            setHoverNode,
            setSelectedNode,
            state,
          },
          [LINK_MODE_KEY as symbol]: {
            isActive: computed(() => false),
          },
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
        stubs: {
          AigenIcon: { template: '<span />' },
        },
      },
    });
    await nextTick();

    // 1. 顶层直属 root 的组件不展示「选择父节点」按钮
    expect(wrapper.find('[title="选择父节点 (Esc / Alt+↑)"]').exists()).toBe(
      false,
    );

    // 2. 选中嵌套在 row -> col(locked) -> nested_input 内的子组件时展示按钮
    state.selectedNode = nestedInput;
    state.matched = [rootNode, rowNode, lockedCol, nestedInput];
    state.hoverNode = topInput;
    await nextTick();

    const selectParentBtn = wrapper.find('[title="选择父节点 (Esc / Alt+↑)"]');
    expect(selectParentBtn.exists()).toBe(true);

    // 点击后跳过锁定 col_1 直接选中 row_1，并清空 hoverNode
    await selectParentBtn.trigger('click');
    await nextTick();

    expect(setHoverNode).toHaveBeenCalledWith(null);
    expect(setSelectedNode).toHaveBeenCalledWith(rowNode);
    expect(state.selectedNode?.id).toBe('row_1');

    // 选中顶层容器 row_1 后（父级仅剩 root），「选择父节点」按钮自动隐藏
    expect(wrapper.find('[title="选择父节点 (Esc / Alt+↑)"]').exists()).toBe(
      false,
    );

    wrapper.unmount();
  });

  it('具名表单（props.name 非 default）内的表单项与按钮可正常定位选中框与悬停框', async () => {
    pluginManager.component.register({
      component: { render: () => null },
      defaultSchema: {
        id: '',
        input: true,
        label: '输入框',
        props: {},
        type: 'input',
      },
    } as any);
    pluginManager.component.register({
      component: { render: () => null },
      defaultSchema: { id: '', label: '按钮', props: {}, type: 'button' },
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

    const formItemEl = document.createElement('div');
    formItemEl.getBoundingClientRect = () => makeRect(120, 90, 400, 32);
    const btnEl = document.createElement('button');
    btnEl.getBoundingClientRect = () => makeRect(120, 140, 80, 32);
    editRangeEl.append(formItemEl, btnEl);

    // 模拟 AigenNode 在具名表单（leaveForm）作用域下注册实例
    pageManager.addComponentInstance(
      'name_input',
      { vnode: { el: formItemEl } } as any,
      'leaveForm',
    );
    pageManager.addComponentInstance('name_input_formItem', {
      vnode: { el: formItemEl },
    } as any);
    pageManager.addComponentInstance(
      'submit_btn',
      { vnode: { el: btnEl } } as any,
      'leaveForm',
    );

    const formNode = {
      id: 'leave_form',
      props: { name: 'leaveForm' },
      type: 'form',
    };
    const inputNode = {
      field: 'name',
      id: 'name_input',
      input: true,
      label: '姓名',
      props: {},
      type: 'input',
    };
    const btnNode = {
      id: 'submit_btn',
      label: '提交',
      props: {},
      type: 'button',
    };

    const state = reactive<{
      disabledHover: boolean;
      hoverNode: any;
      matched: any[];
      selectedNode: any;
    }>({
      disabledHover: false,
      hoverNode: btnNode,
      matched: [{ id: 'root' }, formNode, inputNode],
      selectedNode: inputNode,
    });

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
              schemas: [
                {
                  id: 'root',
                  type: 'page',
                  children: [
                    {
                      ...formNode,
                      children: [inputNode, btnNode],
                    },
                  ],
                },
              ],
            }),
            props: {},
            setHoverNode: vi.fn(),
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
    expect(selector.style.display).not.toBe('none');
    expect(selector.style.width).toBe('400px');
    expect(selector.style.height).toBe('32px');
    expect(selector.style.transform).toBe('translate3d(20px, 40px, 0)');

    // 切换选中具名表单内的按钮（无 _formItem 包裹）也应正常定位选框
    state.selectedNode = btnNode;
    state.hoverNode = null;
    await nextTick();

    expect(selector.style.display).not.toBe('none');
    expect(selector.style.width).toBe('80px');
    expect(selector.style.height).toBe('32px');
    expect(selector.style.transform).toBe('translate3d(20px, 90px, 0)');

    wrapper.unmount();
  });

  it('表格内部滚动、兄弟 DOM 位移、缩放过渡与过期 DOM 引用场景下选中框与悬停框均保持精准同步', async () => {
    pluginManager.component.register({
      component: { render: () => null },
      defaultSchema: { id: '', label: '按钮', props: {}, type: 'button' },
    } as any);

    const { canvasScale, disabledZoom } = useStore();
    canvasScale.value = 0.8;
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

    const pageManager = createPageManager();
    const canvasContainer = document.createElement('div');
    canvasContainer.id = 'canvasContainer';
    const editRangeEl = document.createElement('div');
    editRangeEl.style.overflowX = 'hidden';
    let rangeWidth = 800;
    let rangeHeight = 560;
    editRangeEl.getBoundingClientRect = () =>
      makeRect(100, 160, rangeWidth, rangeHeight);
    Object.defineProperty(editRangeEl, 'offsetWidth', {
      configurable: true,
      get: () => 1000,
    });
    Object.defineProperty(editRangeEl, 'clientWidth', {
      configurable: true,
      get: () => 1000,
    });
    Object.defineProperty(editRangeEl, 'clientHeight', {
      configurable: true,
      get: () => 700,
    });
    Object.defineProperty(editRangeEl, 'scrollWidth', {
      configurable: true,
      get: () => 1200,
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
    canvasContainer.append(editRangeEl);
    document.body.append(canvasContainer);

    const tableBody = document.createElement('div');
    tableBody.className = 'ant-table-body';
    const btnEl = document.createElement('button');
    btnEl.dataset.aigenId = 'btn_in_table';
    // 在 scale=0.8 下，元素未缩放 top=600（位于 clientHeight=700 可视区内，但 > scaled rect.height=560）
    let btnLeft = 260;
    let btnTop = 160 + 600 * 0.8;
    btnEl.getBoundingClientRect = () => makeRect(btnLeft, btnTop, 80, 32);

    const hoverEl = document.createElement('button');
    hoverEl.dataset.aigenId = 'btn_hover';
    let hoverLeft = 340;
    let hoverTop = 160 + 200 * 0.8;
    hoverEl.getBoundingClientRect = () => makeRect(hoverLeft, hoverTop, 64, 24);

    tableBody.append(btnEl, hoverEl);
    editRangeEl.append(tableBody);

    pageManager.addComponentInstance('btn_in_table', {
      vnode: { el: btnEl },
    } as any);
    pageManager.addComponentInstance('btn_hover', {
      vnode: { el: hoverEl },
    } as any);

    const btnNode = {
      id: 'btn_in_table',
      label: '表格按钮',
      props: {},
      type: 'button',
    };
    const hoverNode = {
      id: 'btn_hover',
      label: '悬停按钮',
      props: {},
      type: 'button',
    };
    const offscreenNode = {
      id: 'btn_offscreen',
      label: '下方按钮',
      props: {},
      type: 'button',
    };
    const offscreenEl = document.createElement('button');
    offscreenEl.dataset.aigenId = 'btn_offscreen';
    // 未缩放 top=900, height=40 -> bottom=940, clientHeight=700 -> 期望 scrollTop=240（而非减去 rect.top=160）
    offscreenEl.getBoundingClientRect = () =>
      makeRect(180, 160 + (900 - editRangeEl.scrollTop) * 0.8, 80, 40 * 0.8);
    editRangeEl.append(offscreenEl);
    pageManager.addComponentInstance('btn_offscreen', {
      vnode: { el: offscreenEl },
    } as any);

    const state = reactive<{
      disabledHover: boolean;
      hoverNode: any;
      matched: any[];
      selectedNode: any;
    }>({
      disabledHover: false,
      hoverNode,
      matched: [{ id: 'root' }, btnNode],
      selectedNode: btnNode,
    });

    const wrapper = mount(PreviewWidgets, {
      attachTo: editRangeEl,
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
              schemas: [
                {
                  id: 'root',
                  type: 'page',
                  children: [btnNode, hoverNode, offscreenNode],
                },
              ],
            }),
            props: {},
            setHoverNode: vi.fn(),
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
    flushRaf();

    const selector = wrapper.find('.aigen-selected-widget')
      .element as HTMLElement;
    const hoverBox = wrapper.find('.aigen-hover-widget').element as HTMLElement;

    // 1. 可视区内元素（未缩放 top=600 < clientHeight=700）不因 scaled rect.height=560 误触发滚动
    expect(editRangeEl.scrollTop).toBe(0);
    expect(editRangeEl.scrollLeft).toBe(0);
    expect(selector.style.transform).toBe('translate3d(200px, 600px, 0)');
    expect(hoverBox.style.transform).toBe('translate3d(300px, 200px, 0)');

    // 2. 内部滚动容器（如 .ant-table-body）触发非冒泡 scroll 事件时，捕获阶段监听同步更新选框与悬停框
    btnLeft = 180;
    btnTop = 160 + 560 * 0.8;
    hoverLeft = 260;
    hoverTop = 160 + 160 * 0.8;
    tableBody.dispatchEvent(new Event('scroll', { bubbles: false }));
    flushRaf();
    expect(selector.style.transform).toBe('translate3d(100px, 560px, 0)');
    expect(hoverBox.style.transform).toBe('translate3d(200px, 160px, 0)');

    // 3. 兄弟节点增删导致位移时，容器 MutationObserver 同步重算选框
    btnTop = 160 + 620 * 0.8;
    const sibling = document.createElement('div');
    btnEl.before(sibling);
    await Promise.resolve();
    flushRaf();
    expect(selector.style.transform).toBe('translate3d(100px, 620px, 0)');

    // 4. 缩放过渡动画期间按实时渲染宽/布局宽计算 scale（900/1000=0.9，而非目标 canvasScale=0.5）
    canvasScale.value = 0.5;
    rangeWidth = 900;
    rangeHeight = 630;
    btnLeft = 190; // (190-100)/0.9 = 100
    btnTop = 160 + 90; // 90/0.9 = 100
    const transitionEvent = new Event('transitionend', { bubbles: true });
    Object.defineProperty(transitionEvent, 'propertyName', {
      value: 'transform',
    });
    canvasContainer.dispatchEvent(transitionEvent);
    await nextTick();
    flushRaf();
    expect(selector.style.transform).toBe('translate3d(100px, 100px, 0)');

    // 5. 真正位于可视区外的节点滚动到恰当位置（不减去视口 rect.top，且 overflow-x: hidden 不横滚）
    canvasScale.value = 0.8;
    rangeWidth = 800;
    rangeHeight = 560;
    state.selectedNode = offscreenNode;
    await nextTick();
    expect(editRangeEl.scrollTop).toBe(240);
    expect(editRangeEl.scrollLeft).toBe(0);
    expect(selector.style.transform).toBe('translate3d(100px, 900px, 0)');

    // 用户手动滚走选框后，scroll 监听仅重绘位置，绝不反向拉回滚动条
    editRangeEl.scrollTop = 0;
    editRangeEl.dispatchEvent(new Event('scroll', { bubbles: false }));
    flushRaf();
    expect(editRangeEl.scrollTop).toBe(0);

    // 6. 实例缓存持有已断开 DOM 时回退至 editRange 内实时 [data-aigen-id] 节点
    const detachedEl = document.createElement('button');
    detachedEl.getBoundingClientRect = () => makeRect(0, 0, 10, 10);
    const liveEl = document.createElement('button');
    liveEl.dataset.aigenId = 'btn_stale';
    liveEl.getBoundingClientRect = () => makeRect(180, 240, 120, 32);
    editRangeEl.append(liveEl);
    pageManager.addComponentInstance('btn_stale', {
      vnode: { el: detachedEl },
    } as any);
    const staleNode = {
      id: 'btn_stale',
      label: '新挂载按钮',
      props: {},
      type: 'button',
    };
    state.selectedNode = staleNode;
    await nextTick();
    expect(selector.style.width).toBe('150px');
    expect(selector.style.height).toBe('40px');
    expect(selector.style.transform).toBe('translate3d(100px, 100px, 0)');

    wrapper.unmount();
  });

  it('useDesigner setSelectedNode 在多插槽表格下精确选中前序插槽子节点', () => {
    const btnS1 = { id: 'btn_s1', props: {}, type: 'button' };
    const btnS2 = { id: 'btn_s2', props: {}, type: 'button' };
    const footerBtn = { id: 'btn_footer', props: {}, type: 'button' };
    const { setSelectedNode, state } = useDesigner(
      {
        defaultSchema: {
          methods: {},
          schemas: [
            {
              id: 'root',
              props: {},
              type: 'page',
              children: [
                {
                  id: 'table_1',
                  props: {},
                  type: 'table',
                  slots: {
                    cell_s1: [btnS1],
                    cell_s2: [btnS2],
                    footer: [footerBtn],
                  },
                },
              ],
            },
          ],
        },
      },
      vi.fn(),
    );

    setSelectedNode({ id: 'btn_s1', type: 'button' });
    expect(state.selectedNode?.id).toBe('btn_s1');
    expect(state.matched.map((item) => item.id)).toEqual([
      'root',
      'table_1',
      'btn_s1',
    ]);
  });

  it('操作栏按可视区相对位置停靠（顶部翻转、高容器吸附、右边缘左移）且隐藏元素不跳坐标不误滚、内部表格横滚自动带入可视区', async () => {
    pluginManager.component.register({
      component: { render: () => null },
      defaultSchema: { id: '', label: '卡片', props: {}, type: 'card' },
    } as any);
    pluginManager.component.register({
      component: { render: () => null },
      defaultSchema: { id: '', label: '按钮', props: {}, type: 'button' },
    } as any);

    const { canvasScale, disabledZoom } = useStore();
    canvasScale.value = 1;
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

    const pageManager = createPageManager();
    const editRangeEl = document.createElement('div');
    editRangeEl.style.overflowX = 'hidden';
    editRangeEl.getBoundingClientRect = () => makeRect(100, 50, 700, 500);
    Object.defineProperty(editRangeEl, 'offsetWidth', {
      configurable: true,
      get: () => 700,
    });
    Object.defineProperty(editRangeEl, 'clientWidth', {
      configurable: true,
      get: () => 700,
    });
    Object.defineProperty(editRangeEl, 'clientHeight', {
      configurable: true,
      get: () => 500,
    });
    Object.defineProperty(editRangeEl, 'scrollWidth', {
      configurable: true,
      get: () => 700,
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
    document.body.append(editRangeEl);

    // 1. 高容器 scrolled partway down
    const tallCardEl = document.createElement('div');
    tallCardEl.dataset.aigenId = 'tall_card';
    tallCardEl.getBoundingClientRect = () =>
      makeRect(116, 50 + (240 - editRangeEl.scrollTop), 664, 900);
    editRangeEl.append(tallCardEl);
    pageManager.addComponentInstance('tall_card', {
      vnode: { el: tallCardEl },
    } as any);

    // 2. 靠右边缘按钮
    const rightBtnEl = document.createElement('button');
    rightBtnEl.dataset.aigenId = 'right_btn';
    rightBtnEl.getBoundingClientRect = () =>
      makeRect(100 + 620, 50 + (200 - editRangeEl.scrollTop), 60, 28);
    editRangeEl.append(rightBtnEl);
    pageManager.addComponentInstance('right_btn', {
      vnode: { el: rightBtnEl },
    } as any);

    // 3. 位于未激活 TabPane 的隐藏元素（0x0 且 getClientRects 为空）
    const hiddenTabBtnEl = document.createElement('button');
    hiddenTabBtnEl.dataset.aigenId = 'hidden_tab_btn';
    let isTabHidden = true;
    hiddenTabBtnEl.getBoundingClientRect = () =>
      isTabHidden
        ? makeRect(0, 0, 0, 0)
        : makeRect(120, 50 + (300 - editRangeEl.scrollTop), 88, 32);
    hiddenTabBtnEl.getClientRects = () =>
      (isTabHidden
        ? []
        : [makeRect(120, 350, 88, 32)]) as unknown as DOMRectList;
    editRangeEl.append(hiddenTabBtnEl);
    pageManager.addComponentInstance('hidden_tab_btn', {
      vnode: { el: hiddenTabBtnEl },
    } as any);

    // 4. 位于可横滚表格内的元素
    const tableBody = document.createElement('div');
    tableBody.style.overflowX = 'auto';
    tableBody.style.overflowY = 'hidden';
    tableBody.getBoundingClientRect = () => makeRect(116, 150, 600, 120);
    Object.defineProperty(tableBody, 'clientWidth', {
      configurable: true,
      get: () => 600,
    });
    Object.defineProperty(tableBody, 'scrollWidth', {
      configurable: true,
      get: () => 1200,
    });
    Object.defineProperty(tableBody, 'clientHeight', {
      configurable: true,
      get: () => 120,
    });
    Object.defineProperty(tableBody, 'scrollHeight', {
      configurable: true,
      get: () => 120,
    });
    Object.defineProperty(tableBody, 'scrollLeft', {
      configurable: true,
      value: 0,
      writable: true,
    });
    const innerCellBtn = document.createElement('button');
    innerCellBtn.dataset.aigenId = 'inner_cell_btn';
    innerCellBtn.getBoundingClientRect = () =>
      makeRect(116 + 900 - tableBody.scrollLeft, 180, 100, 28);
    tableBody.append(innerCellBtn);
    editRangeEl.append(tableBody);
    pageManager.addComponentInstance('inner_cell_btn', {
      vnode: { el: innerCellBtn },
    } as any);

    const tallCardNode = {
      id: 'tall_card',
      label: '高卡片',
      props: {},
      type: 'card',
    };
    const rightBtnNode = {
      id: 'right_btn',
      label: '右边缘按钮',
      props: {},
      type: 'button',
    };
    const hiddenTabBtnNode = {
      id: 'hidden_tab_btn',
      label: '隐藏Tab按钮',
      props: {},
      type: 'button',
    };
    const innerCellBtnNode = {
      id: 'inner_cell_btn',
      label: '表格深列按钮',
      props: {},
      type: 'button',
    };

    const state = reactive<{
      disabledHover: boolean;
      hoverNode: any;
      matched: any[];
      selectedNode: any;
    }>({
      disabledHover: false,
      hoverNode: null,
      matched: [{ id: 'root' }, tallCardNode],
      selectedNode: tallCardNode,
    });

    const wrapper = mount(PreviewWidgets, {
      attachTo: editRangeEl,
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
              schemas: [
                {
                  id: 'root',
                  type: 'page',
                  children: [
                    tallCardNode,
                    rightBtnNode,
                    hiddenTabBtnNode,
                    innerCellBtnNode,
                  ],
                },
              ],
            }),
            props: {},
            setHoverNode: vi.fn(),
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

    const actionBox = wrapper.find('.aigen-widget-action-box')
      .element as HTMLElement;
    Object.defineProperty(actionBox, 'offsetWidth', {
      configurable: true,
      get: () => 140,
    });

    (wrapper.vm as any).handleInit(editRangeEl);
    await nextTick();
    flushRaf();

    const selector = wrapper.find('.aigen-selected-widget')
      .element as HTMLElement;

    // 1. 高容器被滚到可视区顶部对齐（viewportTop = 0）时，操作栏不应在 -32px 被裁剪
    editRangeEl.scrollTop = 240;
    editRangeEl.dispatchEvent(new Event('scroll', { bubbles: false }));
    flushRaf();
    expect(actionBox.style.top).toBe('0px');

    // 继续向下滚动 200px（viewportTop = -200）时，操作栏吸附在可视区顶部
    editRangeEl.scrollTop = 440;
    editRangeEl.dispatchEvent(new Event('scroll', { bubbles: false }));
    flushRaf();
    expect(actionBox.style.top).toBe('200px');

    // 2. 靠右边缘节点：操作栏宽 140，从 622 起溢出 700 -> left 应左移 -62px
    editRangeEl.scrollTop = 0;
    state.selectedNode = rightBtnNode;
    await nextTick();
    flushRaf();
    expect(actionBox.style.left).toBe('-62px');

    // 2b. 从右边缘钳制节点切回普通节点：actionBox.style.left 应重置为空串
    const normalBtnEl = document.createElement('button');
    normalBtnEl.dataset.aigenId = 'normal_btn';
    normalBtnEl.getBoundingClientRect = () =>
      makeRect(100 + 40, 50 + (200 - editRangeEl.scrollTop), 80, 28);
    editRangeEl.append(normalBtnEl);
    pageManager.addComponentInstance('normal_btn', {
      vnode: { el: normalBtnEl },
    } as any);
    state.selectedNode = {
      id: 'normal_btn',
      label: '普通按钮',
      props: {},
      type: 'button',
    };
    await nextTick();
    flushRaf();
    expect(actionBox.style.left).toBe('');

    // 3. 隐藏 TabPane 中的节点：隐藏选框且不将 scrollTop 拉回 0；重新显示后自动恢复
    editRangeEl.scrollTop = 240;
    state.selectedNode = hiddenTabBtnNode;
    await nextTick();
    flushRaf();
    expect(selector.style.display).toBe('none');
    expect(editRangeEl.scrollTop).toBe(240);

    isTabHidden = false;
    hiddenTabBtnEl.classList.add('active');
    await Promise.resolve();
    flushRaf();
    await nextTick();
    expect(selector.style.display).not.toBe('none');
    expect(selector.style.transform).toBe('translate3d(20px, 300px, 0)');

    // 4. 横向溢出表格内的节点选中时最小化滚动 .ant-table-body 将其带入可视区
    editRangeEl.scrollTop = 0;
    state.selectedNode = innerCellBtnNode;
    await nextTick();
    flushRaf();
    // 900 + 100 - 600 = 400
    expect(tableBody.scrollLeft).toBe(400);
    expect(selector.style.transform).toBe('translate3d(516px, 130px, 0)');

    wrapper.unmount();
  });

  it('冷启动 showSelector false->true、root 切回子节点、退出 linkMode/interactiveMode 后立即完成右边缘钳制且 0 宽度不死循环', async () => {
    pluginManager.component.register({
      component: { render: () => null },
      defaultSchema: { id: '', label: '按钮', props: {}, type: 'button' },
    } as any);

    const { canvasScale, disabledZoom } = useStore();
    canvasScale.value = 1;
    disabledZoom.value = false;

    const rafCallbacks = new Map<number, FrameRequestCallback>();
    let nextRafId = 1;
    const rafSpy = vi.fn((cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafCallbacks.set(id, cb);
      return id;
    });
    vi.stubGlobal('requestAnimationFrame', rafSpy);
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      rafCallbacks.delete(id);
    });
    const flushRaf = () => {
      const pending = Array.from(rafCallbacks.values());
      rafCallbacks.clear();
      for (const cb of pending) cb(0);
    };

    const pageManager = createPageManager();
    const editRangeEl = document.createElement('div');
    editRangeEl.style.overflowX = 'hidden';
    editRangeEl.getBoundingClientRect = () => makeRect(100, 50, 700, 500);
    Object.defineProperty(editRangeEl, 'offsetWidth', {
      configurable: true,
      get: () => 700,
    });
    Object.defineProperty(editRangeEl, 'clientWidth', {
      configurable: true,
      get: () => 700,
    });
    Object.defineProperty(editRangeEl, 'clientHeight', {
      configurable: true,
      get: () => 500,
    });
    Object.defineProperty(editRangeEl, 'scrollWidth', {
      configurable: true,
      get: () => 700,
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
    document.body.append(editRangeEl);

    const rootEl = document.createElement('div');
    rootEl.dataset.aigenId = 'root';
    rootEl.getBoundingClientRect = () => makeRect(100, 50, 700, 500);
    const rightBtnEl = document.createElement('button');
    rightBtnEl.dataset.aigenId = 'cold_right_btn';
    let rightBtnX = 620;
    rightBtnEl.getBoundingClientRect = () =>
      makeRect(100 + rightBtnX, 200, 60, 28);
    const normalBtnEl = document.createElement('button');
    normalBtnEl.dataset.aigenId = 'cold_normal_btn';
    normalBtnEl.getBoundingClientRect = () => makeRect(100 + 20, 200, 80, 28);
    rootEl.append(normalBtnEl, rightBtnEl);
    editRangeEl.append(rootEl);

    pageManager.addComponentInstance('root', { vnode: { el: rootEl } } as any);
    pageManager.addComponentInstance('cold_right_btn', {
      vnode: { el: rightBtnEl },
    } as any);
    pageManager.addComponentInstance('cold_normal_btn', {
      vnode: { el: normalBtnEl },
    } as any);

    const rootNode = { id: 'root', props: {}, type: 'page' };
    const rightBtnNode = {
      id: 'cold_right_btn',
      label: '冷启动右按钮',
      props: {},
      type: 'button',
    };
    const normalBtnNode = {
      id: 'cold_normal_btn',
      label: '普通按钮',
      props: {},
      type: 'button',
    };

    const linkState = reactive({ isActive: false });
    const state = reactive<{
      disabledHover: boolean;
      hoverNode: any;
      matched: any[];
      selectedNode: any;
    }>({
      disabledHover: false,
      hoverNode: null,
      matched: [],
      selectedNode: null,
    });

    const wrapper = mount(PreviewWidgets, {
      attachTo: editRangeEl,
      global: {
        provide: {
          [CANVAS_DRAG_KEY as symbol]: {
            dragState: reactive({ isDragging: false }),
            lineState: reactive({ id: '', position: '', rect: null }),
          },
          [DESIGNER_CONTEXT_KEY as symbol]: {
            handleDelete: vi.fn(),
            handleDuplicate: vi.fn(),
            pageSchema: reactive({
              schemas: [
                {
                  ...rootNode,
                  children: [normalBtnNode, rightBtnNode],
                },
              ],
            }),
            props: {},
            setHoverNode: vi.fn(),
            setSelectedNode: vi.fn((node: any) => {
              state.selectedNode = node;
            }),
            state,
          },
          [LINK_MODE_KEY as symbol]: {
            isActive: computed(() => linkState.isActive),
          },
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
        stubs: {
          AigenIcon: { props: ['name'], template: '<span />' },
        },
      },
    });

    const selector = wrapper.find('.aigen-selected-widget')
      .element as HTMLElement;
    const actionBox = wrapper.find('.aigen-widget-action-box')
      .element as HTMLElement;

    let forceZeroWidth = false;
    // 真实浏览器中 v-show="false"（display: none）时 offsetWidth 为 0，flush 后变为 140
    Object.defineProperty(actionBox, 'offsetWidth', {
      configurable: true,
      get: () => {
        if (forceZeroWidth || selector.style.display === 'none') {
          return 0;
        }
        return 140;
      },
    });

    (wrapper.vm as any).handleInit(editRangeEl);
    await nextTick();
    expect(selector.style.display).toBe('none');

    // 1. 冷启动首次选中右边缘节点：未依赖外部 rAF，nextTick 后立即完成钳制且无冗余挂起 rAF
    state.selectedNode = rightBtnNode;
    await nextTick();
    await nextTick();
    expect(selector.style.display).not.toBe('none');
    expect(actionBox.style.left).toBe('-62px');
    expect(rafCallbacks.size).toBe(0);

    // 2. 切到普通节点后 left 重置
    state.selectedNode = normalBtnNode;
    await nextTick();
    await nextTick();
    expect(actionBox.style.left).toBe('');

    // 3. 切回 root 再切到右边缘节点（showSelector 保持 true 但 v-show 由 false -> true）
    state.selectedNode = rootNode;
    await nextTick();
    expect(selector.style.display).toBe('none');
    state.selectedNode = rightBtnNode;
    await nextTick();
    await nextTick();
    expect(actionBox.style.left).toBe('-62px');

    // 4. 退出 linkMode 后重新同步并钳制（模拟模式期间布局右移）
    linkState.isActive = true;
    await nextTick();
    expect(selector.style.display).toBe('none');
    rightBtnX = 640; // 642 + 140 - 700 = 82
    linkState.isActive = false;
    await nextTick();
    await nextTick();
    expect(actionBox.style.left).toBe('-82px');

    // 5. 退出 interactiveMode 后重新同步并钳制
    pageManager.isInteractiveMode.value = true;
    await nextTick();
    expect(selector.style.display).toBe('none');
    rightBtnX = 610; // 612 + 140 - 700 = 52
    pageManager.isInteractiveMode.value = false;
    await nextTick();
    await nextTick();
    expect(actionBox.style.left).toBe('-52px');

    // 6. 若操作栏本身真实宽度恒为 0，仅做有界重试，不会无限重排 rAF
    forceZeroWidth = true;
    state.selectedNode = rootNode;
    await nextTick();
    rafSpy.mockClear();
    rafCallbacks.clear();
    state.selectedNode = rightBtnNode;
    await nextTick();
    await nextTick();
    for (let i = 0; i < 5; i++) {
      if (rafCallbacks.size === 0) break;
      flushRaf();
      await nextTick();
    }
    expect(rafSpy.mock.calls.length).toBeLessThanOrEqual(2);
    expect(rafCallbacks.size).toBe(0);

    wrapper.unmount();
  });

  it('拖拽期间内部表格滚动同步更新 dropIndicatorStyle；高度过渡动画期间逐帧跟踪兄弟元素位移并忽略非布局过渡', async () => {
    pluginManager.component.register({
      component: { render: () => null },
      defaultSchema: { id: '', label: '按钮', props: {}, type: 'button' },
    } as any);

    const { canvasScale, disabledZoom } = useStore();
    canvasScale.value = 1;
    disabledZoom.value = false;

    const rafCallbacks = new Map<number, FrameRequestCallback>();
    let nextRafId = 1;
    const rafSpy = vi.fn((cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafCallbacks.set(id, cb);
      return id;
    });
    vi.stubGlobal('requestAnimationFrame', rafSpy);
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      rafCallbacks.delete(id);
    });
    const flushRaf = () => {
      const pending = Array.from(rafCallbacks.values());
      rafCallbacks.clear();
      for (const cb of pending) cb(0);
    };

    const pageManager = createPageManager();
    const canvasContainer = document.createElement('div');
    canvasContainer.id = 'canvasContainer';
    const editRangeEl = document.createElement('div');
    editRangeEl.getBoundingClientRect = () => makeRect(100, 50, 700, 500);
    Object.defineProperty(editRangeEl, 'offsetWidth', {
      configurable: true,
      get: () => 700,
    });
    Object.defineProperty(editRangeEl, 'clientWidth', {
      configurable: true,
      get: () => 700,
    });
    Object.defineProperty(editRangeEl, 'clientHeight', {
      configurable: true,
      get: () => 500,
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
    canvasContainer.append(editRangeEl);
    document.body.append(canvasContainer);

    const tableBody = document.createElement('div');
    tableBody.className = 'ant-table-body';
    const unrelatedBox = document.createElement('div');
    const targetBtn = document.createElement('button');
    targetBtn.dataset.aigenId = 'drag_target_btn';
    let targetTop = 250;
    let targetLeft = 300;
    targetBtn.getBoundingClientRect = () =>
      makeRect(targetLeft, targetTop, 100, 32);
    tableBody.append(targetBtn);

    const sibBtn = document.createElement('button');
    sibBtn.dataset.aigenId = 'sib_btn';
    let sibTop = 320;
    sibBtn.getBoundingClientRect = () => makeRect(140, sibTop, 100, 32);
    editRangeEl.append(tableBody, unrelatedBox, sibBtn);
    pageManager.addComponentInstance('sib_btn', {
      vnode: { el: sibBtn },
    } as any);

    const dragState = reactive({ isDragging: false });
    const lineState = reactive({
      componentName: '',
      forbidden: false,
      forbiddenReason: '',
      id: '',
      position: '',
      rect: { height: 0, left: 0, top: 0, width: 0 },
      slotName: '',
    });
    const sibNode = {
      id: 'sib_btn',
      label: '兄弟按钮',
      props: {},
      type: 'button',
    };
    const state = reactive<{
      disabledHover: boolean;
      hoverNode: any;
      matched: any[];
      selectedNode: any;
    }>({
      disabledHover: false,
      hoverNode: null,
      matched: [{ id: 'root' }, sibNode],
      selectedNode: sibNode,
    });

    const wrapper = mount(PreviewWidgets, {
      attachTo: editRangeEl,
      global: {
        provide: {
          [CANVAS_DRAG_KEY as symbol]: { dragState, lineState },
          [DESIGNER_CONTEXT_KEY as symbol]: {
            handleDelete: vi.fn(),
            handleDuplicate: vi.fn(),
            pageSchema: reactive({
              schemas: [{ id: 'root', type: 'page', children: [sibNode] }],
            }),
            props: {},
            setHoverNode: vi.fn(),
            setSelectedNode: vi.fn(),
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

    // 1. 拖拽期间滚动无关容器不改动 lineState.rect
    dragState.isDragging = true;
    lineState.id = 'drag_target_btn';
    lineState.position = 'top';
    lineState.rect = { height: 32, left: 300, top: 250, width: 100 };
    await nextTick();

    targetTop = 180;
    targetLeft = 220;
    unrelatedBox.dispatchEvent(new Event('scroll', { bubbles: false }));
    await nextTick();
    expect(lineState.rect.top).toBe(250);
    expect(lineState.rect.left).toBe(300);

    // 2. 滚动包含目标的 .ant-table-body 同步更新 lineState.rect 与 dropIndicatorStyle
    tableBody.dispatchEvent(new Event('scroll', { bubbles: false }));
    await nextTick();
    expect(lineState.rect.top).toBe(180);
    expect(lineState.rect.left).toBe(220);
    const indicator = wrapper.find('.aigen-drop-indicator')
      .element as HTMLElement;
    expect(indicator.style.top).toBe('129px'); // 180 - 50 - 1
    expect(indicator.style.left).toBe('120px'); // 220 - 100

    // 3. 若页面内出现重复 data-aigen-id，不做猜测覆盖避免跳行
    const dupTarget = document.createElement('button');
    dupTarget.dataset.aigenId = 'drag_target_btn';
    dupTarget.getBoundingClientRect = () => makeRect(500, 400, 100, 32);
    tableBody.append(dupTarget);
    targetTop = 120;
    tableBody.dispatchEvent(new Event('scroll', { bubbles: false }));
    await nextTick();
    expect(lineState.rect.top).toBe(180);
    dupTarget.remove();
    dragState.isDragging = false;
    lineState.id = '';
    lineState.position = '';

    // 4. 拖拽期间发生 height 过渡动画（无 dragover/scroll），dropIndicatorStyle 逐帧跟随；resize 亦同步刷新
    dragState.isDragging = true;
    lineState.id = 'sib_btn';
    lineState.position = 'top';
    lineState.rect = { height: 32, left: 140, top: 320, width: 100 };
    await nextTick();

    flushRaf();
    rafSpy.mockClear();
    const opacityStart = new Event('transitionstart', { bubbles: true });
    Object.defineProperty(opacityStart, 'propertyName', { value: 'opacity' });
    editRangeEl.dispatchEvent(opacityStart);
    expect(rafSpy).not.toHaveBeenCalled();

    const heightStart = new Event('transitionstart', { bubbles: true });
    Object.defineProperty(heightStart, 'propertyName', { value: 'height' });
    sibTop = 260;
    canvasContainer.dispatchEvent(heightStart);
    flushRaf();
    await nextTick();
    const selector = wrapper.find('.aigen-selected-widget')
      .element as HTMLElement;
    expect(selector.style.transform).toBe('translate3d(40px, 210px, 0)');
    expect(lineState.rect.top).toBe(260);
    expect(indicator.style.top).toBe('209px'); // 260 - 50 - 1

    sibTop = 200;
    flushRaf();
    await nextTick();
    expect(selector.style.transform).toBe('translate3d(40px, 150px, 0)');
    expect(lineState.rect.top).toBe(200);
    expect(indicator.style.top).toBe('149px'); // 200 - 50 - 1

    const heightEnd = new Event('transitionend', { bubbles: true });
    Object.defineProperty(heightEnd, 'propertyName', { value: 'height' });
    canvasContainer.dispatchEvent(heightEnd);
    flushRaf();
    expect(rafCallbacks.size).toBe(0);

    // 窗口 resize 时拖拽指示线亦同步更新
    sibTop = 175;
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect(lineState.rect.top).toBe(175);
    expect(indicator.style.top).toBe('124px'); // 175 - 50 - 1

    // 5. 悬停模态框节点时刷新应定位到 [data-aigen-modal-card] 而非外层遮罩
    const modalBackdrop = document.createElement('div');
    modalBackdrop.dataset.aigenId = 'modal_1';
    modalBackdrop.getBoundingClientRect = () => makeRect(100, 50, 700, 500);
    const modalCard = document.createElement('div');
    modalCard.dataset.aigenModalCard = '';
    modalCard.getBoundingClientRect = () => makeRect(250, 140, 400, 260);
    modalBackdrop.append(modalCard);
    editRangeEl.append(modalBackdrop);
    lineState.id = 'modal_1';
    lineState.position = 'in';
    lineState.rect = { height: 100, left: 200, top: 100, width: 100 };
    editRangeEl.dispatchEvent(new Event('scroll', { bubbles: false }));
    await nextTick();
    expect(lineState.rect).toEqual({
      height: 260,
      left: 250,
      top: 140,
      width: 400,
    });
    modalBackdrop.remove();
    dragState.isDragging = false;
    lineState.id = '';
    lineState.position = '';

    // 6. row-gap 等新补充的布局属性触发跟踪，且卡死过渡按单条目超时淘汰（不被新过渡续命）
    let fakeNow = 10_000;
    vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);
    const stuckEl = document.createElement('div');
    editRangeEl.append(stuckEl);
    const stuckStart = new Event('transitionstart', { bubbles: true });
    Object.defineProperty(stuckStart, 'propertyName', { value: 'row-gap' });
    stuckEl.dispatchEvent(stuckStart);
    expect(rafCallbacks.size).toBeGreaterThan(0);

    fakeNow = 11_500;
    const otherEl = document.createElement('div');
    editRangeEl.append(otherEl);
    const otherStart = new Event('transitionstart', { bubbles: true });
    Object.defineProperty(otherStart, 'propertyName', { value: 'scale' });
    otherEl.dispatchEvent(otherStart);
    flushRaf();
    expect(rafCallbacks.size).toBeGreaterThan(0);

    // 仅结束 otherEl，stuckEl 在 2100ms 后应被单条目淘汰并停止 rAF
    const otherEnd = new Event('transitionend', { bubbles: true });
    Object.defineProperty(otherEnd, 'propertyName', { value: 'scale' });
    otherEl.dispatchEvent(otherEnd);
    fakeNow = 12_100;
    flushRaf();
    expect(rafCallbacks.size).toBe(0);

    wrapper.unmount();
  });

  it('选中操作条内置 toolbar 形态行为徽标（锁定节点同样可见），无行为节点与悬停框保持干净', async () => {
    pluginManager.component.register({
      component: { render: () => null },
      defaultSchema: { id: '', label: '按钮', props: {}, type: 'button' },
    } as any);

    const pageManager = createPageManager();
    pageManager.defaultComponentIds.value = ['locked_evt_btn'];

    const lockedEvtBtn = {
      id: 'locked_evt_btn',
      label: '查询',
      on: { click: [{ methodName: 'doQuery', type: 'custom' }] },
      props: {},
      type: 'button',
    };
    const plainBtn = {
      id: 'plain_btn',
      label: '普通按钮',
      props: {},
      type: 'button',
    };

    const state = reactive<{
      disabledHover: boolean;
      hoverNode: any;
      matched: any[];
      selectedNode: any;
    }>({
      disabledHover: false,
      hoverNode: plainBtn,
      matched: [{ id: 'root' }, lockedEvtBtn],
      selectedNode: lockedEvtBtn,
    });

    const wrapper = mount(PreviewWidgets, {
      global: {
        provide: {
          [CANVAS_DRAG_KEY as symbol]: {
            dragState: reactive({ isDragging: false }),
            lineState: reactive({ id: '', position: '', rect: null }),
          },
          [DESIGNER_CONTEXT_KEY as symbol]: {
            handleDelete: vi.fn(),
            handleDuplicate: vi.fn(),
            pageSchema: reactive({
              reactiveRules: [],
              schemas: [
                {
                  id: 'root',
                  type: 'page',
                  children: [lockedEvtBtn, plainBtn],
                },
              ],
            }),
            props: { lockDefaultSchemaEdit: true },
            setHoverNode: vi.fn(),
            setSelectedNode: vi.fn(),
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
    await nextTick();

    // 锁定节点（isRemovableAndDraggable=false）仍在操作条内展示 toolbar 形态行为徽标
    const actionBox = wrapper.find('.aigen-widget-action-box');
    const toolbarBadge = actionBox.find('.aigen-event-badge--toolbar');
    expect(toolbarBadge.exists()).toBe(true);
    expect(toolbarBadge.text()).toContain('1');
    // 悬停框保持干净，不渲染任何角标
    expect(wrapper.find('.aigen-hover-widget').text()).toBe('');

    // 切换至无行为节点后操作条不展示徽标
    state.selectedNode = plainBtn;
    state.matched = [{ id: 'root' }, plainBtn];
    await nextTick();
    expect(actionBox.find('.aigen-event-badge--toolbar').exists()).toBe(false);

    wrapper.unmount();
  });
});
