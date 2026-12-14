import type { ComponentConfigModel } from '@aigen-designer/types';

import tableConfig from '../table';

export default {
  component: tableConfig.component,
  config: tableConfig.config,
  defaultSchema: {
    field: 'treeTable',
    input: false,
    label: '树状表格',
    props: {
      bordered: true,
      columns: [
        {
          align: 'left',
          columnType: 'normal',
          customSlot: false,
          dataIndex: 'name',
          key: 'name',
          title: '部门名称',
          width: 220,
        },
        {
          align: 'left',
          columnType: 'normal',
          customSlot: false,
          dataIndex: 'code',
          key: 'code',
          title: '部门编码',
          width: 120,
        },
        {
          align: 'left',
          columnType: 'normal',
          customSlot: false,
          dataIndex: 'owner',
          key: 'owner',
          title: '负责人',
        },
        {
          align: 'center',
          columnType: 'normal',
          customSlot: true,
          dataIndex: 'action',
          key: 'action',
          slotName: 'cell_action',
          title: '操作',
          width: 150,
        },
      ],
      dataSource: [
        {
          code: 'RD',
          id: '1',
          name: '研发中心',
          owner: '张三',
          children: [
            {
              code: 'RD-FE',
              id: '1-1',
              name: '前端架构组',
              owner: '李四',
            },
            {
              code: 'RD-BE',
              id: '1-2',
              name: '后端服务组',
              owner: '王五',
            },
          ],
        },
        {
          code: 'PD',
          id: '2',
          name: '产品中心',
          owner: '赵六',
          children: [
            {
              code: 'PD-UX',
              id: '2-1',
              name: '体验设计组',
              owner: '周七',
            },
          ],
        },
      ],
      defaultExpandAllRows: true,
      indentSize: 18,
      pagination: false,
      rowKey: 'id',
      rowSelectionConfig: {
        checkStrictly: true,
        fixed: '',
        hideSelectAll: false,
        preserveSelectedRowKeys: false,
        type: 'checkbox',
      },
      rowSelectionEnabled: false,
      scroll: {
        scrollToFirstRowOnChange: true,
      },
      showExpandColumn: true,
      showHeader: true,
      showSorterTooltip: true,
      size: 'middle',
      tableLayout: 'auto',
      childrenColumnName: 'children',
    },
    slots: {
      cell_action: [],
    },
    type: 'tree-table',
  },
  groupName: '数据展示',
  icon: 'icon--aigen--account-tree-outline-rounded',
  sort: 955,
} as ComponentConfigModel;
