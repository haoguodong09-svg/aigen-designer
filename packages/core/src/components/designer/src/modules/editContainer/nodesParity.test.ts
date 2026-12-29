import type { ComponentSchema } from '@aigen-designer/types';

import { mount } from '@vue/test-utils';
import { defineComponent, h, reactive, ref } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化触发 useFormSchema 未定义
import { pluginManager } from '@aigen-designer/manager';
// eslint-disable-next-line perfectionist/sort-imports
import {
  DESIGNER_CONTEXT_KEY,
  PAGE_MANAGER_KEY,
  provideCanvasDrag,
  provideLinkMode,
} from '@aigen-designer/hooks';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { cancelCanvasDragOver, flushCanvasDragOver } from './dragDropHelper';

let EditNodes: any;

beforeAll(async () => {
  pluginManager.component.register({
    component: defineComponent({
      name: 'StubCol',
      setup(_, { slots }) {
        return () => h('div', slots.default?.());
      },
    }),
    config: { attribute: [] },
    defaultSchema: { label: '栅格列', type: 'col', children: [] },
    editConstraints: { preserveDropBox: true },
  });
  pluginManager.component.register({
    component: defineComponent({
      name: 'StubTabPane',
      setup(_, { slots }) {
        return () => h('div', slots.default?.());
      },
    }),
    config: { attribute: [] },
    defaultSchema: { label: '标签页', type: 'tab-pane', children: [] },
    editConstraints: { preserveDropBox: true },
  });
  pluginManager.component.register({
    component: defineComponent({
      name: 'StubCollapseItem',
      setup(_, { slots }) {
        return () => h('div', slots.default?.());
      },
    }),
    config: { attribute: [] },
    defaultSchema: { label: '面板项', type: 'collapse-item', children: [] },
    editConstraints: {
      immovable: true,
      preserveDropBox: true,
      parentWhitelist: ['collapse'],
    },
  });
  pluginManager.component.register({
    component: defineComponent({
      name: 'StubRow',
      setup(_, { slots }) {
        return () => h('div', slots.default?.());
      },
    }),
    config: { attribute: [] },
    defaultSchema: { label: '栅格行', type: 'row', children: [] },
    editConstraints: { childImmovable: true, childWhitelist: ['col'] },
  });
  pluginManager.component.register({
    component: defineComponent({
      name: 'StubCollapse',
      setup(_, { slots }) {
        return () => h('div', slots.default?.());
      },
    }),
    config: { attribute: [] },
    defaultSchema: { label: '折叠面板', type: 'collapse', children: [] },
    editConstraints: {
      childImmovable: true,
      childWhitelist: ['collapse-item'],
    },
  });
  pluginManager.component.register({
    component: defineComponent({
      name: 'StubCard',
      setup(_, { slots }) {
        return () => h('div', slots.default?.());
      },
    }),
    config: { attribute: [], slots: { extra: { label: '额外操作' } } },
    defaultSchema: { label: '卡片', type: 'card', children: [] },
  });
  pluginManager.component.register({
    component: defineComponent({
      name: 'StubTable',
      setup() {
        return () => h('div');
      },
    }),
    config: { attribute: [] },
    defaultSchema: { label: '表格', type: 'table' },
  });
  pluginManager.component.register({
    component: defineComponent({
      name: 'StubButton',
      setup() {
        return () => h('button', '按钮');
      },
    }),
    config: { attribute: [] },
    defaultSchema: { label: '按钮', type: 'button' },
    editConstraints: { inline: true },
  });

  const mod = await import('./nodes.vue');
  EditNodes = mod.default;
});

function mountNodes(options: {
  containerSchema: ComponentSchema;
  rootSchema?: ComponentSchema;
  schemas: ComponentSchema[];
  slotName?: string;
}) {
  const root = options.rootSchema ?? {
    id: 'root',
    props: {},
    type: 'page',
    children: [],
  };
  const pageSchema = reactive({
    canvas: {},
    reactiveRules: [],
    schemas: [root],
    vars: {},
  });

  const designerContext = {
    clearHoverNode: vi.fn(),
    handleDelete: vi.fn(),
    handleDuplicate: vi.fn(),
    handleImported: vi.fn(),
    handleToggleDeviceMode: vi.fn(),
    importSchema: vi.fn(),
    pageSchema,
    preview: vi.fn(),
    props: { draggable: true, hiddenHeader: true },
    reset: vi.fn(),
    revoke: {
      currentRecord: ref({ type: '初始化' }),
      push: vi.fn(),
      recordList: ref([]),
      undoList: ref([]),
    },
    save: vi.fn(),
    setDisabledHover: vi.fn(),
    setHoverNode: vi.fn(),
    setSelectedNode: vi.fn(),
    state: reactive({
      disabledHover: false,
      hoverNode: null,
      matched: [],
      selectedNode: root,
    }),
  };

  const pageManager = {
    componentInstances: ref({}),
    findInstance: vi.fn(),
    isInteractiveMode: ref(false),
  };

  const Wrapper = defineComponent({
    setup() {
      provideCanvasDrag();
      provideLinkMode();
      return () =>
        h(EditNodes, {
          containerSchema: options.containerSchema,
          schemas: options.schemas,
          slotName: options.slotName,
        });
    },
  });

  return mount(Wrapper, {
    global: {
      provide: {
        [DESIGNER_CONTEXT_KEY as symbol]: designerContext,
        [PAGE_MANAGER_KEY as symbol]: pageManager,
      },
      stubs: {
        AigenNodeItem: defineComponent({
          name: 'AigenNodeItem',
          props: ['draggable', 'schema'],
          setup(props) {
            return () =>
              h('div', { 'data-aigen-id': (props.schema as any)?.id });
          },
        }),
      },
    },
  });
}

describe('nodes.vue WYSIWYG is-contents 透传一致性', () => {
  const sampleChild: ComponentSchema = { id: 'btn_1', type: 'button' };

  it('具名插槽：非空时启用 is-contents，空态时保留 is-empty 拖放占位', () => {
    const cardSchema: ComponentSchema = {
      id: 'card_1',
      slots: { extra: [sampleChild], footer: [] },
      type: 'card',
      children: [],
    };

    const nonEmptyExtra = mountNodes({
      containerSchema: cardSchema,
      schemas: [sampleChild],
      slotName: 'extra',
    });
    const extraRange = nonEmptyExtra.find('.aigen-draggable-range');
    expect(extraRange.classes()).toContain('aigen-slot-range');
    expect(extraRange.classes()).toContain('aigen-slot-range--inline');
    expect(extraRange.classes()).toContain('is-contents');
    expect(extraRange.classes()).not.toContain('is-empty');

    const emptyFooter = mountNodes({
      containerSchema: cardSchema,
      schemas: [],
      slotName: 'footer',
    });
    const footerRange = emptyFooter.find('.aigen-draggable-range');
    expect(footerRange.classes()).toContain('aigen-slot-range');
    expect(footerRange.classes()).toContain('is-empty');
    expect(footerRange.classes()).not.toContain('is-contents');
  });

  it.each([
    ['col', 'flex'],
    ['tab-pane', 'grid'],
    ['collapse-item', 'inline-flex'],
    ['col', 'inline-grid'],
  ] as const)(
    'preserveDropBox 面板 (%s) 配置 display: %s 时非空启用 is-contents，空态保留 is-empty',
    (type, display) => {
      const panelSchema: ComponentSchema = {
        id: `${type}_1`,
        props: { style: { display } },
        type,
        children: [sampleChild],
      };

      const nonEmpty = mountNodes({
        containerSchema: panelSchema,
        schemas: [sampleChild],
      });
      const nonEmptyRange = nonEmpty.find('.aigen-draggable-range');
      expect(nonEmptyRange.classes()).toContain('aigen-panel-range');
      expect(nonEmptyRange.classes()).toContain('is-contents');
      expect(nonEmptyRange.classes()).not.toContain('is-empty');

      const empty = mountNodes({
        containerSchema: { ...panelSchema, children: [] },
        schemas: [],
      });
      const emptyRange = empty.find('.aigen-draggable-range');
      expect(emptyRange.classes()).toContain('aigen-panel-range');
      expect(emptyRange.classes()).toContain('is-empty');
      expect(emptyRange.classes()).not.toContain('is-contents');
    },
  );

  it('普通非 flex/grid 的 preserveDropBox 面板保留块级落点盒（不启用 is-contents）', () => {
    const colSchema: ComponentSchema = {
      id: 'col_plain',
      props: { style: { padding: '8px' } },
      type: 'col',
      children: [sampleChild],
    };

    const wrapper = mountNodes({
      containerSchema: colSchema,
      schemas: [sampleChild],
    });
    const range = wrapper.find('.aigen-draggable-range');
    expect(range.classes()).toContain('aigen-panel-range');
    expect(range.classes()).not.toContain('is-contents');
    expect(range.classes()).not.toContain('is-empty');
  });

  it('根容器 root：配置 flex/grid 且非空时启用 is-contents，常规块级或空态时不启用 is-contents', () => {
    const flexRoot: ComponentSchema = {
      id: 'root',
      props: { style: { display: 'flex', gap: '16px' } },
      type: 'page',
      children: [sampleChild],
    };
    const flexRootWrapper = mountNodes({
      containerSchema: flexRoot,
      rootSchema: flexRoot,
      schemas: [sampleChild],
    });
    expect(flexRootWrapper.find('.aigen-draggable-range').classes()).toContain(
      'is-contents',
    );

    const emptyFlexRootWrapper = mountNodes({
      containerSchema: { ...flexRoot, children: [] },
      rootSchema: { ...flexRoot, children: [] },
      schemas: [],
    });
    expect(
      emptyFlexRootWrapper.find('.aigen-draggable-range').classes(),
    ).toContain('is-empty');
    expect(
      emptyFlexRootWrapper.find('.aigen-draggable-range').classes(),
    ).not.toContain('is-contents');

    const plainRoot: ComponentSchema = {
      id: 'root',
      props: {},
      type: 'page',
      children: [sampleChild],
    };
    const plainRootWrapper = mountNodes({
      containerSchema: plainRoot,
      rootSchema: plainRoot,
      schemas: [sampleChild],
    });
    expect(
      plainRootWrapper.find('.aigen-draggable-range').classes(),
    ).not.toContain('is-contents');
    expect(
      plainRootWrapper.find('.aigen-draggable-range').classes(),
    ).not.toContain('is-empty');
  });
});

function createBubblingDragEvent(
  type: 'dragover' | 'drop',
  clientX: number,
  clientY: number,
): DragEvent {
  const event = new Event(type, {
    bubbles: true,
    cancelable: true,
  }) as DragEvent;
  Object.defineProperties(event, {
    clientX: { value: clientX },
    clientY: { value: clientY },
    dataTransfer: { value: { dropEffect: 'none' } },
  });
  return event;
}

function mockElementRect(
  el: Element | null,
  rect: { height: number; left: number; top: number; width: number },
) {
  if (!el) return;
  (el as HTMLElement).getBoundingClientRect = () =>
    ({
      bottom: rect.top + rect.height,
      height: rect.height,
      left: rect.left,
      right: rect.left + rect.width,
      top: rect.top,
      width: rect.width,
    }) as DOMRect;
}

function mountRealBubblingCanvas(root: ComponentSchema) {
  const pageSchema = reactive({
    canvas: {},
    reactiveRules: [],
    schemas: [root],
    vars: {},
  });

  const designerContext = {
    clearHoverNode: vi.fn(),
    handleDelete: vi.fn(),
    handleDuplicate: vi.fn(),
    handleImported: vi.fn(),
    handleToggleDeviceMode: vi.fn(),
    importSchema: vi.fn(),
    pageSchema,
    preview: vi.fn(),
    props: { draggable: true, hiddenHeader: true },
    reset: vi.fn(),
    revoke: {
      currentRecord: ref({ type: '初始化' }),
      push: vi.fn(),
      recordList: ref([]),
      undoList: ref([]),
    },
    save: vi.fn(),
    setDisabledHover: vi.fn(),
    setHoverNode: vi.fn(),
    setSelectedNode: vi.fn(),
    state: reactive({
      disabledHover: false,
      hoverNode: null,
      matched: [],
      selectedNode: root,
    }),
  };

  const pageManager = {
    componentInstances: ref({}),
    findInstance: vi.fn(),
    isInteractiveMode: ref(false),
  };

  const RealisticNodeItem: any = defineComponent({
    name: 'AigenNodeItem',
    props: ['draggable', 'schema'],
    setup(props) {
      return () => {
        const schema = props.schema as ComponentSchema;
        if (schema.type === 'table') {
          const slotList = schema.slots?.cell_action ?? [];
          return h('div', { 'data-aigen-id': schema.id }, [
            h('div', { class: 'ant-table' }, [
              h(
                'div',
                {
                  class: 'aigen-table-cell-slot',
                  'data-table-slot': 'cell_action',
                },
                [
                  h(EditNodes, {
                    containerSchema: schema,
                    schemas: slotList,
                    slotName: 'cell_action',
                  }),
                ],
              ),
            ]),
          ]);
        }

        if (schema.type === 'card') {
          const extraList = schema.slots?.extra ?? [];
          return h('div', { 'data-aigen-id': schema.id }, [
            h('div', { class: 'ant-card-head' }, [
              h('div', { class: 'ant-card-head-title' }, '标题'),
              h('div', { class: 'ant-card-extra' }, [
                h(EditNodes, {
                  containerSchema: schema,
                  schemas: extraList,
                  slotName: 'extra',
                }),
              ]),
            ]),
            h('div', { class: 'ant-card-body' }, [
              h(EditNodes, {
                containerSchema: schema,
                schemas: schema.children ?? [],
              }),
            ]),
          ]);
        }

        if (schema.type === 'row' || schema.type === 'collapse') {
          // 模拟真实 nodeItem.vue：childImmovable 容器无外层 .aigen-draggable-range，直接渲染子项
          return h(
            'div',
            { 'data-aigen-id': schema.id },
            (schema.children ?? []).map((child) =>
              h(RealisticNodeItem, {
                draggable: false,
                key: child.id,
                schema: child,
              }),
            ),
          );
        }

        if (schema.type === 'col') {
          return h('div', { class: 'ant-col', 'data-aigen-id': schema.id }, [
            h(EditNodes, {
              containerSchema: schema,
              schemas: schema.children ?? [],
            }),
          ]);
        }

        if (schema.type === 'collapse-item') {
          return h(
            'div',
            { class: 'ant-collapse-item', 'data-aigen-id': schema.id },
            [
              h('div', { class: 'ant-collapse-header' }, '面板1'),
              h('div', { class: 'ant-collapse-content' }, [
                h('div', { class: 'ant-collapse-content-box' }, [
                  h(EditNodes, {
                    containerSchema: schema,
                    schemas: schema.children ?? [],
                  }),
                ]),
              ]),
            ],
          );
        }

        return h('button', { 'data-aigen-id': schema.id }, schema.label || '');
      };
    },
  });

  let canvasDragRef!: ReturnType<typeof provideCanvasDrag>;

  const Wrapper = defineComponent({
    setup() {
      canvasDragRef = provideCanvasDrag();
      provideLinkMode();
      return () =>
        h('div', { 'data-aigen-id': root.id }, [
          h(EditNodes, {
            containerSchema: root,
            schemas: root.children ?? [],
          }),
        ]);
    },
  });

  const wrapper = mount(Wrapper, {
    attachTo: document.body,
    global: {
      components: {
        AigenNodeItem: RealisticNodeItem,
      },
      provide: {
        [DESIGNER_CONTEXT_KEY as symbol]: designerContext,
        [PAGE_MANAGER_KEY as symbol]: pageManager,
      },
      stubs: {
        AigenNodeItem: RealisticNodeItem,
      },
    },
  });

  return { canvasDrag: canvasDragRef, designerContext, pageSchema, wrapper };
}

describe('nodes.vue 真实 DOM 冒泡 dragover 集成测试', () => {
  afterEach(() => {
    cancelCanvasDragOver();
    document.body.innerHTML = '';
  });

  it('非空 [data-table-slot] 空白处冒泡到 root nodes.vue 时，精准落入表格 cell_action 插槽而非表格/root', () => {
    const tableSchema: ComponentSchema = {
      id: 'table_1',
      props: {
        columns: [{ customSlot: true, key: 'action', slotName: 'cell_action' }],
      },
      slots: {
        cell_action: [{ id: 'btn_cell_1', label: '编辑', type: 'button' }],
      },
      type: 'table',
    };
    const rootSchema: ComponentSchema = {
      id: 'root',
      type: 'page',
      children: [tableSchema],
    };

    const { canvasDrag, wrapper } = mountRealBubblingCanvas(rootSchema);
    const tableSlotEl = wrapper.find('[data-table-slot="cell_action"]').element;
    const cellBtnEl = wrapper.find('[data-aigen-id="btn_cell_1"]').element;
    const slotRangeEl = wrapper.find(
      '.aigen-draggable-range[data-container-id="table_1"][data-slot-name="cell_action"]',
    );

    expect(slotRangeEl.classes()).toContain('is-contents');
    mockElementRect(cellBtnEl, { height: 28, left: 40, top: 60, width: 50 });

    canvasDrag.startDrag({ label: '删除', type: 'button' }, 'new');
    tableSlotEl.dispatchEvent(createBubblingDragEvent('dragover', 120, 74));
    flushCanvasDragOver();

    expect(canvasDrag.lineState.id).toBe('btn_cell_1');
    expect(canvasDrag.lineState.position).toBe('right');
    expect(canvasDrag.lineState.forbidden).toBe(false);

    tableSlotEl.dispatchEvent(createBubblingDragEvent('drop', 120, 74));
    expect(tableSchema.slots?.cell_action).toHaveLength(2);
    expect(rootSchema.children).toHaveLength(1);
    wrapper.unmount();
  });

  it('非空 Card.extra 空白处冒泡到 root nodes.vue 时落入 extra 插槽，而 Card.body 保持常规容器/兄弟拖拽行为', () => {
    const cardSchema: ComponentSchema = {
      id: 'card_1',
      slots: {
        extra: [{ id: 'btn_card_extra', label: '更多', type: 'button' }],
      },
      type: 'card',
      children: [{ id: 'btn_card_body', label: '内容按钮', type: 'button' }],
    };
    const rootSchema: ComponentSchema = {
      id: 'root',
      type: 'page',
      children: [cardSchema],
    };

    const { canvasDrag, wrapper } = mountRealBubblingCanvas(rootSchema);
    const cardEl = wrapper.find('[data-aigen-id="card_1"]').element;
    const cardExtraEl = wrapper.find('.ant-card-extra').element;
    const cardBodyEl = wrapper.find('.ant-card-body').element;
    const extraBtnEl = wrapper.find('[data-aigen-id="btn_card_extra"]').element;

    mockElementRect(cardEl, { height: 200, left: 0, top: 0, width: 400 });
    mockElementRect(extraBtnEl, { height: 24, left: 300, top: 10, width: 40 });

    // 1. Card.extra 空白处 -> 落入 card_1.slots.extra
    canvasDrag.startDrag({ label: '新增', type: 'button' }, 'new');
    cardExtraEl.dispatchEvent(createBubblingDragEvent('dragover', 360, 22));
    flushCanvasDragOver();

    expect(canvasDrag.lineState.id).toBe('btn_card_extra');
    expect(canvasDrag.lineState.position).toBe('right');
    expect(canvasDrag.lineState.forbidden).toBe(false);

    cardExtraEl.dispatchEvent(createBubblingDragEvent('drop', 360, 22));
    expect(cardSchema.slots?.extra).toHaveLength(2);
    expect(cardSchema.children).toHaveLength(1);
    expect(rootSchema.children).toHaveLength(1);

    // 2. Card.body 底边缘 -> 保持常规兄弟拖拽（插入到 card_1 之后、root.children 内）
    canvasDrag.startDrag({ label: '下方按钮', type: 'button' }, 'new');
    cardBodyEl.dispatchEvent(createBubblingDragEvent('dragover', 200, 195));
    flushCanvasDragOver();

    expect(canvasDrag.lineState.id).toBe('card_1');
    expect(canvasDrag.lineState.position).toBe('bottom');
    expect(canvasDrag.lineState.forbidden).toBe(false);

    cardBodyEl.dispatchEvent(createBubblingDragEvent('drop', 200, 195));
    expect(rootSchema.children).toHaveLength(2);
    expect(cardSchema.slots?.extra).toHaveLength(2);
    wrapper.unmount();
  });

  it('Row (childImmovable) 内 flex Col 空白间隙冒泡到 root nodes.vue 时，精准落入 Col 而非 Row/root', () => {
    const colSchema: ComponentSchema = {
      id: 'col_1',
      props: { style: { display: 'flex', gap: '12px' } },
      type: 'col',
      children: [{ id: 'btn_col_1', label: '列内按钮', type: 'button' }],
    };
    const rowSchema: ComponentSchema = {
      id: 'row_1',
      type: 'row',
      children: [colSchema],
    };
    const rootSchema: ComponentSchema = {
      id: 'root',
      type: 'page',
      children: [rowSchema],
    };

    const { canvasDrag, wrapper } = mountRealBubblingCanvas(rootSchema);
    const colEl = wrapper.find('[data-aigen-id="col_1"]').element;
    const colBtnEl = wrapper.find('[data-aigen-id="btn_col_1"]').element;
    const colRange = wrapper.find(
      '.aigen-draggable-range[data-container-id="col_1"]',
    );

    expect(colRange.classes()).toContain('is-contents');
    expect(
      wrapper
        .find('.aigen-draggable-range[data-container-id="row_1"]')
        .exists(),
    ).toBe(false);
    mockElementRect(colBtnEl, { height: 32, left: 20, top: 20, width: 60 });

    canvasDrag.startDrag({ label: '新按钮', type: 'button' }, 'new');
    colEl.dispatchEvent(createBubblingDragEvent('dragover', 120, 36));
    flushCanvasDragOver();

    expect(canvasDrag.lineState.id).toBe('btn_col_1');
    expect(canvasDrag.lineState.position).toBe('right');
    expect(canvasDrag.lineState.forbidden).toBe(false);

    colEl.dispatchEvent(createBubblingDragEvent('drop', 120, 36));
    expect(colSchema.children).toHaveLength(2);
    expect(rowSchema.children).toHaveLength(1);
    expect(rootSchema.children).toHaveLength(1);
    wrapper.unmount();
  });

  it('Collapse (childImmovable) 内 CollapseItem 内边距冒泡到 root nodes.vue 时，精准落入 CollapseItem 而非 Collapse/root', () => {
    const ciSchema: ComponentSchema = {
      id: 'ci_1',
      type: 'collapse-item',
      children: [{ id: 'btn_ci_1', label: '面板按钮', type: 'button' }],
    };
    const emptyCiSchema: ComponentSchema = {
      id: 'ci_2',
      type: 'collapse-item',
      children: [],
    };
    const collapseSchema: ComponentSchema = {
      id: 'collapse_1',
      type: 'collapse',
      children: [ciSchema, emptyCiSchema],
    };
    const rootSchema: ComponentSchema = {
      id: 'root',
      type: 'page',
      children: [collapseSchema],
    };

    const { canvasDrag, wrapper } = mountRealBubblingCanvas(rootSchema);
    const contentBoxes = wrapper.findAll('.ant-collapse-content-box');
    const ciContentBox = contentBoxes[0]?.element as HTMLElement;
    const emptyCiContentBox = contentBoxes[1]?.element as HTMLElement;
    const ciBtnEl = wrapper.find('[data-aigen-id="btn_ci_1"]').element;
    const ciRange = wrapper.find(
      '.aigen-draggable-range[data-container-id="ci_1"]',
    );
    const emptyCiRangeEl = wrapper.find(
      '.aigen-draggable-range[data-container-id="ci_2"]',
    ).element;

    expect(ciRange.classes()).toContain('aigen-panel-range');
    expect(ciRange.classes()).not.toContain('is-contents');
    mockElementRect(ciBtnEl, { height: 32, left: 24, top: 40, width: 80 });
    mockElementRect(emptyCiRangeEl, {
      height: 54,
      left: 24,
      top: 120,
      width: 240,
    });

    // 1. 非空 CollapseItem 的 .ant-collapse-content-box 内边距 -> 落入 ci_1.children
    canvasDrag.startDrag({ label: '新按钮', type: 'button' }, 'new');
    ciContentBox.dispatchEvent(createBubblingDragEvent('dragover', 150, 56));
    flushCanvasDragOver();

    expect(canvasDrag.lineState.id).toBe('btn_ci_1');
    expect(canvasDrag.lineState.forbidden).toBe(false);

    ciContentBox.dispatchEvent(createBubblingDragEvent('drop', 150, 56));
    expect(ciSchema.children).toHaveLength(2);
    expect(collapseSchema.children).toHaveLength(2);
    expect(rootSchema.children).toHaveLength(1);

    // 2. 空 CollapseItem 的 .ant-collapse-content-box 内边距 -> POSITION.IN 落入 ci_2.children
    canvasDrag.startDrag({ label: '空面板按钮', type: 'button' }, 'new');
    emptyCiContentBox.dispatchEvent(
      createBubblingDragEvent('dragover', 10, 140),
    );
    flushCanvasDragOver();

    expect(canvasDrag.lineState.id).toBe('ci_2');
    expect(canvasDrag.lineState.position).toBe('in');
    expect(canvasDrag.lineState.forbidden).toBe(false);

    emptyCiContentBox.dispatchEvent(createBubblingDragEvent('drop', 10, 140));
    expect(emptyCiSchema.children).toHaveLength(1);
    expect(collapseSchema.children).toHaveLength(2);
    expect(rootSchema.children).toHaveLength(1);
    wrapper.unmount();
  });
});
