import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, reactive } from 'vue';

import { createPageManager } from '@aigen-designer/manager';
import { ElTable, ElTableColumn } from 'element-plus';
// eslint-disable-next-line perfectionist/sort-imports
import { injectTableRowScope, PAGE_MANAGER_KEY } from '@aigen-designer/hooks';
import { describe, expect, it, vi } from 'vitest';

import TableConfig from '../table';
import AigenElTable from '../table/table.vue';
import TreeTableConfig from '../tree-table';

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
  { age: 32, id: '1', name: '李四' },
  { age: 24, id: '2', name: '张三' },
];

describe('elementPlus table 适配层、固定列与受控排序重置', () => {
  it('config.action 注册真实可调用方法（clearSort/clearFilters/clearSelection/resetState/doLayout）而非重复事件', () => {
    const actionTypes = (TableConfig.config.action ?? []).map((a) => a.type);
    expect(actionTypes).toEqual(
      expect.arrayContaining([
        'clearSort',
        'clearFilters',
        'clearSelection',
        'resetState',
      ]),
    );
    expect(actionTypes).not.toContain('rowClick');
    expect(actionTypes).not.toContain('change');
  });

  it('设计态下仅第 1 行渲染唯一插槽容器，运行态每行注入独立 TableRowScope', async () => {
    const designPm = createPageManager();
    designPm.setDesignMode(true);
    const designWrapper = mount(AigenElTable, {
      global: {
        provide: { [PAGE_MANAGER_KEY as symbol]: designPm },
      },
      props: {
        componentSchema: {
          id: 'ep_tbl_design',
          props: {
            columns: baseColumns,
            dataSource: baseDataSource,
            pagination: false,
            rowKey: 'id',
          },
          slots: { cell_action: [] },
          type: 'table',
        },
      },
      slots: {
        cell_action: () => h('span', { class: 'slot-editor-node' }, '编辑'),
      },
    });
    await flushPromises();
    await nextTick();

    expect(designWrapper.findAll('.aigen-table-cell-slot')).toHaveLength(1);
    expect(designWrapper.findAll('.aigen-table-cell-slot-mirror')).toHaveLength(
      1,
    );
    designWrapper.unmount();

    const runtimePm = createPageManager();
    runtimePm.setDesignMode(false);
    const runtimeWrapper = mount(AigenElTable, {
      global: {
        provide: { [PAGE_MANAGER_KEY as symbol]: runtimePm },
      },
      props: {
        componentSchema: {
          id: 'ep_tbl_runtime',
          props: {
            columns: baseColumns,
            dataSource: baseDataSource,
            pagination: false,
            rowKey: 'id',
          },
          slots: { cell_action: [] },
          type: 'table',
        },
      },
      slots: {
        cell_action: () => h(RowScopeReader),
      },
    });
    await flushPromises();
    await nextTick();

    expect(
      runtimeWrapper.findAll('.aigen-table-cell-slot.is-runtime'),
    ).toHaveLength(2);
    expect(
      runtimeWrapper.findAll('.row-scope-text').map((el) => el.text()),
    ).toEqual(['0:李四', '1:张三']);
    runtimeWrapper.unmount();
  });

  it('无宽固定列自动赋予安全默认宽度，且数字字符串 width 归一化为 number', async () => {
    const wrapper = mount(AigenElTable, {
      props: {
        componentSchema: {
          id: 'ep_tbl_fixed',
          props: {
            columns: [
              { columnType: 'index', fixed: 'left', key: 'idx', title: '序号' },
              {
                dataIndex: 'orderNo',
                fixed: 'left',
                key: 'orderNo',
                title: '订单号',
              },
              {
                dataIndex: 'customer',
                key: 'customer',
                title: '客户',
                width: '220',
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
            dataSource: [{ customer: '华东大区', id: '1', orderNo: 'SO-001' }],
            pagination: false,
            rowKey: 'id',
          },
          type: 'table',
        },
      },
    });
    await nextTick();

    const cols = wrapper.findAllComponents(ElTableColumn);
    expect(cols).toHaveLength(4);
    expect(cols[0].props('fixed')).toBe('left');
    expect(cols[0].props('width')).toBe(64);
    expect(cols[1].props('fixed')).toBe('left');
    expect(cols[1].props('width')).toBe(140);
    expect(cols[2].props('width')).toBe(220);
    expect(cols[3].props('fixed')).toBe('right');
    expect(cols[3].props('width')).toBe(150);

    wrapper.unmount();
  });

  it('支持受控 sortOrder (含 JSExpression 与 null 清空) 及暴露 clearSort / resetState / sort 命令', async () => {
    const pageManager = createPageManager();
    pageManager.setDesignMode(false);
    pageManager.setVar('ageSort', 'descend');

    const schema = reactive({
      id: 'ep_tbl_sort',
      props: {
        columns: [
          { dataIndex: 'name', key: 'name', title: '姓名' },
          {
            dataIndex: 'age',
            key: 'age',
            sorter: true,
            sortOrder: { type: 'JSExpression', value: 'vars.ageSort' },
            title: '年龄',
          },
        ],
        dataSource: baseDataSource,
        pagination: false,
        rowKey: 'id',
      },
      type: 'table',
    });

    const wrapper = mount(AigenElTable, {
      global: {
        provide: { [PAGE_MANAGER_KEY as symbol]: pageManager },
      },
      props: { componentSchema: schema as any },
    });
    await nextTick();
    await nextTick();

    const elTable = wrapper.findComponent(ElTable);
    const clearSortSpy = vi.spyOn(elTable.vm as any, 'clearSort');
    const clearFilterSpy = vi.spyOn(elTable.vm as any, 'clearFilter');
    const clearSelectionSpy = vi.spyOn(elTable.vm as any, 'clearSelection');
    const sortSpy = vi.spyOn(elTable.vm as any, 'sort');

    // 通过变量将受控 sortOrder 置为 null，应触发底层 ElTable.clearSort()
    pageManager.setVar('ageSort', null);
    await nextTick();
    await nextTick();
    expect(clearSortSpy).toHaveBeenCalled();

    const api = wrapper.vm as any;
    expect(typeof api.clearSort).toBe('function');
    expect(typeof api.clearFilters).toBe('function');
    expect(typeof api.clearFilter).toBe('function');
    expect(typeof api.clearSelection).toBe('function');
    expect(typeof api.resetState).toBe('function');
    expect(typeof api.sort).toBe('function');
    expect(typeof api.doLayout).toBe('function');

    // sort() 支持 Antd 风格的 'ascend' 并归一化为 'ascending'
    api.sort('age', 'ascend');
    expect(sortSpy).toHaveBeenCalledWith('age', 'ascending');

    // resetState() 同时清空排序、筛选与勾选
    clearSortSpy.mockClear();
    api.resetState();
    expect(clearSortSpy).toHaveBeenCalledTimes(1);
    expect(clearFilterSpy).toHaveBeenCalledTimes(1);
    expect(clearSelectionSpy).toHaveBeenCalledTimes(1);

    wrapper.unmount();
  });

  it('树状表格预设可正常渲染并保留第 1 行唯一插槽', async () => {
    const pageManager = createPageManager();
    pageManager.setDesignMode(true);

    const wrapper = mount(AigenElTable, {
      global: {
        provide: { [PAGE_MANAGER_KEY as symbol]: pageManager },
      },
      props: {
        componentSchema: {
          ...TreeTableConfig.defaultSchema,
          id: 'ep_tree_tbl_1',
        },
      },
      slots: {
        cell_action: () => h('span', { class: 'tree-action-slot' }, '操作'),
      },
    });
    await flushPromises();
    await nextTick();

    expect(wrapper.findAll('.aigen-table-cell-slot')).toHaveLength(1);
    expect(wrapper.findAll('.tree-action-slot')).toHaveLength(1);
    wrapper.unmount();
  });

  it('受控 sortState 同步不触发死循环/冗余 sortChange 与 change 事件', async () => {
    const pageManager = createPageManager();
    pageManager.setDesignMode(false);
    pageManager.setVar('sortCfg', { order: 'descend', prop: 'age' });

    const wrapper = mount(AigenElTable, {
      global: {
        provide: { [PAGE_MANAGER_KEY as symbol]: pageManager },
      },
      props: {
        componentSchema: {
          id: 'ep_tbl_silent_sort',
          props: {
            columns: [
              { dataIndex: 'name', key: 'name', title: '姓名' },
              { dataIndex: 'age', key: 'age', sorter: true, title: '年龄' },
            ],
            dataSource: baseDataSource,
            pagination: false,
            rowKey: 'id',
            sortState: { type: 'JSExpression', value: 'vars.sortCfg' },
          },
          type: 'table',
        },
      },
    });
    await flushPromises();
    await nextTick();

    // 程序化同步受控 sortState 不得触发对外 sortChange / change
    expect(wrapper.emitted('sortChange')).toBeUndefined();
    expect(wrapper.emitted('change')).toBeUndefined();

    // 外部重置 sortState 为 null，同步清空也不得触发冗余事件
    pageManager.setVar('sortCfg', null);
    await flushPromises();
    await nextTick();
    expect(wrapper.emitted('sortChange')).toBeUndefined();
    expect(wrapper.emitted('change')).toBeUndefined();

    wrapper.unmount();
  });

  it('运行态空数组插槽不吞掉默认 UI，筛选事件还原原始数值/布尔类型，且单选遵循受控 selectedRowKeys 与对象分页表达式', async () => {
    const pageManager = createPageManager();
    pageManager.setDesignMode(false);
    pageManager.setFormData({ page: 2 }, 'queryForm');
    pageManager.setVar('selectedIds', ['2']);

    const wrapper = mount(AigenElTable, {
      global: {
        provide: { [PAGE_MANAGER_KEY as symbol]: pageManager },
      },
      props: {
        componentSchema: {
          id: 'ep_tbl_audit',
          props: {
            columns: [
              {
                dataIndex: 'active',
                filters: [
                  { text: '启用', value: true },
                  { text: '停用', value: false },
                ],
                key: 'active',
                title: '启用',
              },
              {
                dataIndex: 'status',
                filters: [
                  { text: '待审核', value: 1 },
                  { text: '已通过', value: 2 },
                ],
                key: 'status',
                title: '状态',
              },
            ],
            dataSource: [
              { active: true, id: '1', status: 1 },
              { active: false, id: '2', status: 2 },
            ],
            pagination: {
              current: { type: 'JSExpression', value: 'forms.queryForm.page' },
              pageSize: 10,
              total: 35,
            },
            rowKey: 'id',
            rowSelectionConfig: {
              selectedRowKeys: {
                type: 'JSExpression',
                value: 'vars.selectedIds',
              },
              type: 'radio',
            },
            rowSelectionEnabled: true,
          },
          slots: {
            emptyText: [],
            expandedRowRender: [],
            footer: [],
            title: [],
          },
          type: 'table',
        },
      },
    });
    await flushPromises();
    await nextTick();

    // 运行态空数组插槽不得渲染空白 title/footer 容器或展开列
    expect(wrapper.find('.aigen-el-table-title').exists()).toBe(false);
    expect(wrapper.find('.aigen-el-table-footer').exists()).toBe(false);
    expect(wrapper.find('.el-table__expand-column').exists()).toBe(false);

    // 对象形 pagination 中 forms.queryForm.page 表达式应被正确解包为第 2 页
    expect(wrapper.find('.el-pager .is-active').text()).toBe('2');

    // 筛选事件应把字符串化的 'true' / '1' 还原为原始 boolean / number
    const elTable = wrapper.findComponent(ElTable);
    elTable.vm.$emit('filter-change', { active: ['true'], status: ['1'] });
    await nextTick();
    const changeEvents = wrapper.emitted('change');
    expect(changeEvents).toBeTruthy();
    expect(changeEvents?.[0]?.[1]).toEqual({ active: [true], status: [1] });

    // 受控单选模式下，外部 selectedRowKeys=['2'] 锁定选中态，点击其他行仅派发事件不本地覆写
    const radios = wrapper.findAll('.el-radio');
    expect(radios).toHaveLength(2);
    expect(radios[1].classes()).toContain('is-checked');
    expect(radios[0].classes()).not.toContain('is-checked');

    wrapper.unmount();
  });
});
