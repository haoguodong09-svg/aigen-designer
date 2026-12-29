import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, reactive } from 'vue';

// 必须在 @aigen-designer/hooks 之前加载，避免循环 barrel 初始化异常
import { createPageManager } from '@aigen-designer/manager';
import { Table as AntdTable } from 'ant-design-vue';
import { beforeAll, describe, expect, it } from 'vitest';
// eslint-disable-next-line perfectionist/sort-imports
import { injectTableRowScope, PAGE_MANAGER_KEY } from '@aigen-designer/hooks';

import TableConfig from '../table';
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

  it('固定列自动规范化数字字符串列宽、补齐缺省宽、下限保护 scroll.x 并让出 tableLayout', () => {
    const wrapper = mount(AigenTable, {
      props: {
        componentSchema: {
          id: 'tbl_fixed_guard',
          props: {
            columns: [
              {
                dataIndex: 'orderNo',
                fixed: 'left',
                key: 'orderNo',
                title: '订单编号',
                width: '160',
              },
              {
                dataIndex: 'customer',
                key: 'customer',
                title: '客户名称',
                width: 220,
              },
              {
                dataIndex: 'createdAt',
                key: 'createdAt',
                title: '创建时间',
                width: 180,
              },
              {
                customSlot: true,
                dataIndex: 'action',
                fixed: 'right',
                key: 'action',
                slotName: 'cell_action',
                title: '操作',
              },
            ],
            dataSource: [
              {
                createdAt: '2026-12-28',
                customer: '测试客户',
                id: '1',
                orderNo: 'SO-001',
              },
            ],
            pagination: false,
            rowKey: 'id',
            scroll: { x: 400 },
            tableLayout: 'auto',
          },
          type: 'table',
        },
      },
    });

    const innerTable = wrapper.findComponent(AntdTable);
    const cols = innerTable.props('columns') as Array<Record<string, any>>;
    expect(cols[0]?.width).toBe(160);
    expect(cols[3]?.width).toBe(150);
    // 160 + 220 + 180 + 150 = 710 > 400，应自动提升 scroll.x 下限并取消强制 auto
    expect((innerTable.props('scroll') as Record<string, any>)?.x).toBe(710);
    expect(innerTable.props('tableLayout')).toBeUndefined();

    // 默认配置不再硬编码 tableLayout: 'auto'，且 config.action 注册可调用实例方法
    expect(
      (TableConfig.defaultSchema.props as Record<string, any>).tableLayout,
    ).toBeUndefined();
    expect(
      (TreeTableConfig.defaultSchema.props as Record<string, any>).tableLayout,
    ).toBeUndefined();
    expect(TableConfig.config.action?.map((a) => a.type)).toEqual([
      'clearSort',
      'clearFilters',
      'clearSelection',
      'resetState',
    ]);

    wrapper.unmount();
  });

  it('支持非受控排序 clearSort()/resetState() 与受控 sortOrder: null / sortState 清除', async () => {
    const schema = reactive<Record<string, any>>({
      id: 'tbl_sort_reset',
      props: {
        columns: [
          { dataIndex: 'name', key: 'name', title: '名称' },
          { dataIndex: 'amount', key: 'amount', sorter: true, title: '金额' },
        ],
        dataSource: [
          { amount: 200, id: '1', name: 'B' },
          { amount: 100, id: '2', name: 'A' },
        ],
        pagination: false,
        rowKey: 'id',
      },
      type: 'table',
    });

    const wrapper = mount(AigenTable, {
      props: { componentSchema: schema as any },
    });

    // 1. 点击金额表头触发排序，再调用暴露的 clearSort() 立即清除排序状态
    const amountHeader = wrapper.findAll('th')[1];
    await amountHeader.trigger('click');
    await nextTick();
    const innerTable = wrapper.findComponent(AntdTable);
    expect((innerTable.props('columns') as any[])[1].sortOrder).toBe('ascend');

    // dataSource 更新（如筛选/分页）不得意外清空当前激活排序
    schema.props.dataSource = [
      { amount: 300, id: '3', name: 'C' },
      { amount: 50, id: '4', name: 'D' },
    ];
    await nextTick();
    expect((innerTable.props('columns') as any[])[1].sortOrder).toBe('ascend');

    // clearSort() 立即清空排序
    (wrapper.vm as any).clearSort();
    await nextTick();
    expect((innerTable.props('columns') as any[])[1].sortOrder).toBeNull();

    // 2. 受控 sortOrder 支持 ascending/descending 归一化与显式 null 透传
    schema.props.columns = [
      { dataIndex: 'name', key: 'name', title: '名称' },
      {
        dataIndex: 'amount',
        key: 'amount',
        sorter: true,
        sortOrder: 'descending',
        title: '金额',
      },
    ];
    await nextTick();
    expect((innerTable.props('columns') as any[])[1].sortOrder).toBe('descend');

    schema.props.columns = [
      { dataIndex: 'name', key: 'name', title: '名称' },
      {
        dataIndex: 'amount',
        key: 'amount',
        sorter: true,
        sortOrder: null,
        title: '金额',
      },
    ];
    await nextTick();
    expect('sortOrder' in (innerTable.props('columns') as any[])[1]).toBe(true);
    expect((innerTable.props('columns') as any[])[1].sortOrder).toBeNull();

    // 3. 顶层受控 sortState 支持声明式设置与清空
    schema.props.columns = [
      { dataIndex: 'name', key: 'name', title: '名称' },
      { dataIndex: 'amount', key: 'amount', sorter: true, title: '金额' },
    ];
    schema.props.sortState = { field: 'amount', order: 'ascending' };
    await nextTick();
    expect((innerTable.props('columns') as any[])[1].sortOrder).toBe('ascend');

    schema.props.sortState = null;
    await nextTick();
    expect((innerTable.props('columns') as any[])[1].sortOrder).toBeNull();

    wrapper.unmount();
  });

  it('支持对象 pagination 中嵌套 forms 表达式、运行态忽略空数组插槽，且固定选择/展开列触发 scroll.x 保护', () => {
    const pageManager = createPageManager();
    pageManager.setDesignMode(false);
    pageManager.setFormData({ total: 42 }, 'queryForm');

    const runtimeWrapper = mount(AigenTable, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: {
          id: 'tbl_audit_fixes',
          props: {
            columns: [
              { dataIndex: 'name', key: 'name', title: '名称', width: 200 },
            ],
            dataSource: baseDataSource,
            pagination: {
              pageSize: 10,
              total: {
                type: 'JSExpression',
                value: 'forms.queryForm.total',
              },
            },
            rowKey: 'id',
            rowSelectionConfig: { fixed: 'left', type: 'checkbox' },
            rowSelectionEnabled: true,
          },
          slots: {
            expandedRowRender: [],
            footer: [],
            title: [],
          },
          type: 'table',
        },
      },
    });

    const innerTable = runtimeWrapper.findComponent(AntdTable);
    expect((innerTable.props('pagination') as Record<string, any>)?.total).toBe(
      42,
    );
    // 仅固定选择列时仍触发 scroll.x 保护（200 + 48 = 248）
    expect((innerTable.props('scroll') as Record<string, any>)?.x).toBe(248);
    // 运行态空数组 slots 不应渲染空 title/footer/expandedRowRender 包装器
    expect(runtimeWrapper.find('.aigen-table-extra-slot').exists()).toBe(false);
    expect(runtimeWrapper.find('.ant-table-row-expand-icon').exists()).toBe(
      false,
    );
    runtimeWrapper.unmount();

    // 设计态仍保留空数组 slots 以便拖入组件
    pageManager.setDesignMode(true);
    const designWrapper = mount(AigenTable, {
      global: {
        provide: {
          [PAGE_MANAGER_KEY as symbol]: pageManager,
        },
      },
      props: {
        componentSchema: {
          id: 'tbl_design_empty_slots',
          props: {
            columns: [{ dataIndex: 'name', key: 'name', title: '名称' }],
            dataSource: baseDataSource,
            pagination: false,
            rowKey: 'id',
          },
          slots: {
            title: [],
          },
          type: 'table',
        },
      },
    });
    expect(designWrapper.find('.aigen-table-extra-slot').exists()).toBe(true);
    designWrapper.unmount();
  });
});
