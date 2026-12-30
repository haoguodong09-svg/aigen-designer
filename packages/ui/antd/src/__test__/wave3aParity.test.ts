import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, provide, reactive } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import { createPageManager } from '@aigen-designer/manager';
import { Collapse as AntdCollapse, Tabs as AntdTabs } from 'ant-design-vue';
import { beforeAll, describe, expect, it } from 'vitest';
/* eslint-disable perfectionist/sort-imports */
import {
  DESIGNER_CONTEXT_KEY,
  injectTableRowScope,
  NODE_ATTRS_KEY,
  PAGE_MANAGER_KEY,
  provideCanvasDrag,
  provideInEditCanvas,
} from '@aigen-designer/hooks';
/* eslint-enable perfectionist/sort-imports */

import CollapseItem from '../collapse-item/collapseItem';
import Collapse from '../collapse/collapse';
import TabPane from '../tab-pane/tabPane';
import AigenTable from '../table/table.vue';
import Tabs from '../tabs/tabs';

beforeAll(() => {
  if (!window.matchMedia) {
    window.matchMedia = () =>
      ({
        addEventListener: () => {},
        addListener: () => {},
        dispatchEvent: () => false,
        matches: false,
        media: '',
        onchange: null,
        removeEventListener: () => {},
        removeListener: () => {},
      }) as MediaQueryList;
  }
});

const RowScopeReader = defineComponent({
  setup() {
    const scope = injectTableRowScope();
    return () =>
      h(
        'span',
        { class: 'design-row-scope' },
        scope?.value
          ? `${scope.value.rowIndex}:${scope.value.row.name}:${String(scope.value.text)}`
          : 'no-scope',
      );
  },
});

describe('Antd Wave 3A parity (P2-04 TableCellScope in design mode, P2-07 tabs/collapse keys)', () => {
  it('P2-04: wraps custom column slots and expandedRowRender in TableCellScope during design/edit mode', async () => {
    const pageManager = createPageManager();
    pageManager.setDesignMode(true);

    const wrapper = mount(AigenTable, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: {
          id: 'antd_tbl_design_scope',
          props: {
            columns: [
              {
                customSlot: true,
                dataIndex: 'name',
                key: 'op',
                slotName: 'cell_op',
                title: '操作',
              },
            ],
            dataSource: [
              { id: '1', name: 'RowA' },
              { id: '2', name: 'RowB' },
            ],
            expandedRowKeys: ['1'],
            pagination: false,
            rowKey: 'id',
          },
          slots: {
            cell_op: [{ id: 's1', type: 'span' }],
            expandedRowRender: [{ id: 'e1', type: 'span' }],
          },
          type: 'table',
        },
      },
      slots: {
        cell_op: () => h(RowScopeReader),
        expandedRowRender: () => h(RowScopeReader),
      },
    });
    await nextTick();

    const texts = wrapper.findAll('.design-row-scope').map((n) => n.text());
    expect(texts).toContain('0:RowA:RowA');
    expect(texts).toContain('0:RowA:undefined');
    expect(texts).not.toContain('no-scope');
    wrapper.unmount();
  });

  it('P2-07: respects props.key/name/label/tab on tabs/tab-pane and props.key/name/header/title on collapse/collapse-item', async () => {
    const tabsSchema = reactive({
      id: 'tabs_1',
      props: { defaultValue: 'tp2' },
      type: 'tabs',
      children: [
        {
          children: [],
          id: 'tp1',
          label: '标签一',
          props: { key: 'k_first', label: '来自label一' },
          type: 'tab-pane',
        },
        {
          children: [],
          id: 'tp2',
          label: '标签二',
          props: { name: 'n_second', tab: '来自tab二' },
          type: 'tab-pane',
        },
      ],
    });

    const tabsWrapper = mount(Tabs, {
      props: { componentSchema: tabsSchema as any },
      slots: {
        node: (slotProps: any) => h(TabPane, slotProps),
      },
    });
    await nextTick();
    expect(tabsWrapper.findComponent(AntdTabs).props('activeKey')).toBe(
      'n_second',
    );
    expect(tabsWrapper.text()).toContain('来自label一');
    expect(tabsWrapper.text()).toContain('来自tab二');
    tabsWrapper.unmount();

    const collapseSchema = reactive({
      id: 'col_1',
      props: { accordion: true },
      type: 'collapse',
      children: [
        {
          children: [],
          id: 'ci_1',
          label: '默认1',
          props: { header: '头部1', key: 'ck_1' },
          type: 'collapse-item',
        },
        {
          children: [],
          id: 'ci_2',
          label: '默认2',
          props: { name: 'cn_2', title: '标题2' },
          type: 'collapse-item',
        },
      ],
    });
    const designerState = reactive({
      disabledHover: false,
      hoverNode: null,
      matched: [] as any[],
      selectedNode: null as any,
    });
    const MockNodeItem = defineComponent({
      props: { schema: { required: true, type: Object } },
      setup(props, { attrs }) {
        provide(NODE_ATTRS_KEY, attrs);
        return () => h(CollapseItem, { componentSchema: props.schema as any });
      },
    });
    const Host = defineComponent({
      setup() {
        provideCanvasDrag();
        provideInEditCanvas(true);
        provide(DESIGNER_CONTEXT_KEY, { state: designerState } as any);
        return () =>
          h(
            Collapse,
            { componentSchema: collapseSchema as any },
            {
              'edit-node': () =>
                collapseSchema.children.map((child) =>
                  h(MockNodeItem, { key: child.id, schema: child }),
                ),
            },
          );
      },
    });

    const colWrapper = mount(Host);
    await nextTick();
    expect(colWrapper.findComponent(AntdCollapse).props('activeKey')).toEqual([
      'ck_1',
    ]);
    expect(colWrapper.text()).toContain('头部1');
    expect(colWrapper.text()).toContain('标题2');
    designerState.matched = [collapseSchema, collapseSchema.children[1]];
    await nextTick();
    expect(colWrapper.findComponent(AntdCollapse).props('activeKey')).toEqual([
      'cn_2',
    ]);
    colWrapper.unmount();

    // defaultValue 命中 props.name（同时存在 props.key）时，需与 Codegen 一致解析为 props.key
    const tabsByNameSchema = reactive({
      id: 'tabs_by_name',
      props: { defaultValue: 'n_second' },
      type: 'tabs',
      children: [
        {
          children: [],
          id: 'tp1',
          label: '标签一',
          props: { key: 'k_first' },
          type: 'tab-pane',
        },
        {
          children: [],
          id: 'tp2',
          label: '标签二',
          props: { key: 'k_second', name: 'n_second' },
          type: 'tab-pane',
        },
      ],
    });
    const tabsByNameWrapper = mount(Tabs, {
      props: { componentSchema: tabsByNameSchema as any },
      slots: { node: (slotProps: any) => h(TabPane, slotProps) },
    });
    await nextTick();
    expect(tabsByNameWrapper.findComponent(AntdTabs).props('activeKey')).toBe(
      'k_second',
    );
    tabsByNameWrapper.unmount();
  });
});
