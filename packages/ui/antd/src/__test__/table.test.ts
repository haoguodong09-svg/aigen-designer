import { mount } from '@vue/test-utils';
import { beforeAll, describe, expect, it } from 'vitest';
import { defineComponent, h } from 'vue';

import { createPageManager } from '@aigen-designer/manager';
import { injectTableRowScope, PAGE_MANAGER_KEY } from '@aigen-designer/hooks';

import AigenTable from '../table/table.vue';
import TreeTableConfig from '../tree-table';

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
        { class: 'row-scope-text' },
        scope?.value
          ? `${scope.value.rowIndex}:${scope.value.row.name}`
          : 'no-scope',
      );
  },
});

const baseColumns = [
  { columnType: 'index', key: 'idx', title: '序号' },
  { dataIndex: 'name', key: 'name', title: '姓名' },
  {
    customSlot: true,
    dataIndex: 'action',
    key: 'action',
    slotName: 'cell_action',
    title: '操作',
  },
];

const baseDataSource = [
  { id: '1', name: '张三' },
  { id: '2', name: '李四' },
];

describe('antd table 适配层与列插槽隔离', () => {
  it('设计态下仅第 1 行渲染唯一可拖拽插槽容器，其余行渲染镜像占位', () => {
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
          id: 'table_1',
          props: {
            columns: baseColumns,
            dataSource: baseDataSource,
            pagination: false,
            rowKey: 'id',
          },
          slots: {
            cell_action: [],
          },
          type: 'table',
        },
      },
      slots: {
        cell_action: () => h('span', { class: 'slot-editor-node' }, '编辑'),
      },
    });

    const slotContainers = wrapper.findAll('.aigen-table-cell-slot');
    const mirrorContainers = wrapper.findAll('.aigen-table-cell-slot-mirror');
    expect(slotContainers).toHaveLength(1);
    expect(mirrorContainers).toHaveLength(1);
    expect(wrapper.findAll('.slot-editor-node')).toHaveLength(1);

    const rows = wrapper.findAll('tbody tr.ant-table-row');
    expect(rows).toHaveLength(2);
    expect(rows[0].find('td').text()).toBe('1');
    expect(rows[1].find('td').text()).toBe('2');

    wrapper.unmount();
  });

  it('设计态下数据源为空且存在自定义插槽列时，提供 1 条占位行保持插槽可拖入', () => {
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
          id: 'table_2',
          props: {
            columns: baseColumns,
            dataSource: [],
            pagination: false,
            rowKey: 'id',
          },
          slots: {
            cell_action: [],
          },
          type: 'table',
        },
      },
      slots: {
        cell_action: () => h('span', { class: 'slot-empty-zone' }, '拖入'),
      },
    });

    expect(wrapper.findAll('.aigen-table-cell-slot')).toHaveLength(1);
    expect(wrapper.findAll('.slot-empty-zone')).toHaveLength(1);

    wrapper.unmount();
  });

  it('运行态下每一行独立渲染插槽并注入各自的行作用域数据', () => {
    const pageManager = createPageManager();
    pageManager.setDesignMode(false);
    const wrapper = mount(AigenTable, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: {
          id: 'table_3',
          props: {
            columns: baseColumns,
            dataSource: baseDataSource,
            pagination: false,
            rowKey: 'id',
          },
          slots: {
            cell_action: [],
          },
          type: 'table',
        },
      },
      slots: {
        cell_action: () => h(RowScopeReader),
      },
    });

    const runtimeSlots = wrapper.findAll('.aigen-table-cell-slot.is-runtime');
    expect(runtimeSlots).toHaveLength(2);
    expect(wrapper.findAll('.aigen-table-cell-slot-mirror')).toHaveLength(0);

    const texts = wrapper.findAll('.row-scope-text').map((node) => node.text());
    expect(texts).toEqual(['0:张三', '1:李四']);

    wrapper.unmount();
  });

  it('支持全量参数（分页配置、行选择、表级 title/footer 插槽、嵌套表达式）', () => {
    const pageManager = createPageManager();
    pageManager.setDesignMode(false);
    pageManager.setVar('totalCount', 30);

    const wrapper = mount(AigenTable, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: {
          id: 'table_4',
          props: {
            bordered: true,
            columns: [
              {
                dataIndex: 'name',
                key: 'name',
                sorter: true,
                title: '姓名',
              },
            ],
            dataSource: baseDataSource,
            pagination: true,
            paginationConfig: {
              pageSize: 1,
              total: { type: 'JSExpression', value: 'vars.totalCount' },
            },
            rowKey: 'id',
            rowSelectionConfig: {
              type: 'checkbox',
            },
            rowSelectionEnabled: true,
            scroll: { x: '800' },
          },
          slots: {
            footer: [],
            title: [],
          },
          type: 'table',
        },
      },
      slots: {
        footer: () => h('div', { class: 'custom-table-footer' }, '底部汇总'),
        title: () => h('div', { class: 'custom-table-title' }, '用户列表'),
      },
    });

    expect(wrapper.find('.ant-table-bordered').exists()).toBe(true);
    expect(wrapper.find('.ant-table-selection-column').exists()).toBe(true);
    expect(wrapper.find('.custom-table-title').text()).toBe('用户列表');
    expect(wrapper.find('.custom-table-footer').text()).toBe('底部汇总');
    expect(wrapper.find('.ant-pagination').exists()).toBe(true);
    expect(wrapper.findAll('.ant-pagination-item').length).toBeGreaterThan(1);

    wrapper.unmount();
  });

  it('树状表格预设示例可正确展开嵌套 children 子节点并保留第 1 行唯一插槽', () => {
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
          ...TreeTableConfig.defaultSchema,
          id: 'tree_table_1',
        },
      },
      slots: {
        cell_action: () => h('span', { class: 'tree-action-slot' }, '操作'),
      },
    });

    const rows = wrapper.findAll('tbody tr.ant-table-row');
    expect(rows.length).toBe(5);
    expect(wrapper.findAll('.ant-table-row-expand-icon-expanded').length).toBe(
      2,
    );
    expect(wrapper.findAll('.aigen-table-cell-slot')).toHaveLength(1);
    expect(wrapper.findAll('.tree-action-slot')).toHaveLength(1);

    wrapper.unmount();
  });
});
