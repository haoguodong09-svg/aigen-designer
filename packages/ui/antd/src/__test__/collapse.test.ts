import { describe, expect, it } from 'vitest';
import { defineComponent, h, nextTick, provide, reactive } from 'vue';
import { mount } from '@vue/test-utils';

import '@aigen-designer/manager';
import {
  DESIGNER_CONTEXT_KEY,
  NODE_ATTRS_KEY,
  provideCanvasDrag,
  provideInEditCanvas,
  useNodeAttrs,
} from '@aigen-designer/hooks';

import CollapseConfig from '../collapse';
import Collapse from '../collapse/collapse';
import CollapseItemConfig from '../collapse-item';
import CollapseItem from '../collapse-item/collapseItem';

describe('antd collapse 设计态容器与折叠展开行为', () => {
  it('collapse 与 collapse-item 声明了完整的 TinyEngine 对齐嵌套约束与不可拆分面板', () => {
    expect(CollapseConfig.editConstraints?.childImmovable).toBe(true);
    expect(CollapseConfig.editConstraints?.childWhitelist).toEqual([
      'collapse-item',
    ]);
    expect(CollapseItemConfig.editConstraints?.immovable).toBe(true);
    expect(CollapseItemConfig.editConstraints?.locked).toBeFalsy();
    expect(CollapseItemConfig.editConstraints?.parentWhitelist).toEqual([
      'collapse',
    ]);
    expect(CollapseItemConfig.editConstraints?.preserveDropBox).toBe(true);
  });

  it('设计态下正确透传 #edit-node 拖放区、支持拖拽悬停展开收起面板及大纲选中联动展开', async () => {
    const collapseSchema = reactive({
      children: [
        { children: [], id: 'ci_1', label: '面板1', type: 'collapse-item' },
        {
          children: [{ id: 'rate_nested', label: '评分', type: 'rate' }],
          id: 'ci_2',
          label: '面板2',
          type: 'collapse-item',
        },
      ],
      id: 'collapse_1',
      label: '折叠面板',
      props: {
        accordion: false,
        bordered: true,
        expandIconPosition: 'start',
      },
      type: 'collapse',
    });

    const designerState = reactive({
      disabledHover: false,
      hoverNode: null,
      matched: [] as any[],
      selectedNode: null as any,
    });

    let canvasDrag!: ReturnType<typeof provideCanvasDrag>;

    // 模拟 nodeItem.vue 的无包装穿透行为：向 child 提供 NODE_ATTRS_KEY，并透传 #edit-node 拖放区
    const MockNodeItem = defineComponent({
      props: {
        schema: { required: true, type: Object },
      },
      setup(props, { attrs }) {
        provide(NODE_ATTRS_KEY, attrs);
        return () =>
          h(
            CollapseItem,
            { componentSchema: props.schema as any },
            {
              'edit-node': () =>
                h(
                  'div',
                  {
                    class: 'aigen-draggable-range aigen-panel-range',
                    'data-container-id': (props.schema as any).id,
                  },
                  `dropzone:${(props.schema as any).id}`,
                ),
            },
          );
      },
    });

    const Host = defineComponent({
      setup() {
        canvasDrag = provideCanvasDrag();
        provideInEditCanvas(true);
        provide(DESIGNER_CONTEXT_KEY, {
          state: designerState,
        } as any);

        return () =>
          h(
            Collapse,
            { componentSchema: collapseSchema as any },
            {
              'edit-node': () =>
                collapseSchema.children.map((child) =>
                  h(MockNodeItem, {
                    key: child.id,
                    schema: child,
                  }),
                ),
            },
          );
      },
    });

    const wrapper = mount(Host);
    await nextTick();

    // 1. 初始默认展开面板1，渲染其 #edit-node 拖放区；面板2 处于收起态
    expect(wrapper.find('[data-container-id="ci_1"]').exists()).toBe(true);
    expect(wrapper.find('[data-container-id="ci_1"]').text()).toBe(
      'dropzone:ci_1',
    );
    expect(wrapper.find('[data-container-id="ci_2"]').exists()).toBe(false);

    // 2. 拖拽新组件经过收起态面板2时，立即自动展开并呈现 ci_2 拖放区
    canvasDrag.startDrag({ label: '按钮', type: 'button' }, 'new');
    await wrapper.find('[data-aigen-id="ci_2"]').trigger('dragover');
    await nextTick();
    expect(wrapper.find('[data-container-id="ci_2"]').exists()).toBe(true);
    canvasDrag.endDrag();

    // 3. 在手风琴模式下，大纲/面包屑选中嵌套于面板1内的组件或面板本身时自动联动切换展开态
    collapseSchema.props.accordion = true;
    designerState.matched = [collapseSchema, collapseSchema.children[0]];
    await nextTick();
    expect(wrapper.find('[data-aigen-id="ci_1"]').classes()).toContain(
      'ant-collapse-item-active',
    );

    designerState.matched = [
      collapseSchema,
      collapseSchema.children[1],
      collapseSchema.children[1].children[0],
    ];
    await nextTick();
    expect(wrapper.find('[data-aigen-id="ci_2"]').classes()).toContain(
      'ant-collapse-item-active',
    );
    expect(useNodeAttrs).toBeDefined();
  });
});
