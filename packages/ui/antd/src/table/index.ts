import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  component: () => import('./table.vue'),
  config: {
    action: [
      {
        description: '表格分页、排序或筛选发生变化时触发',
        type: 'change',
      },
      {
        description: '拖拽调整列宽时触发',
        type: 'resizeColumn',
      },
      {
        description: '点击行展开或收起图标时触发',
        type: 'expand',
      },
      {
        description: '展开行集合发生变化时触发',
        type: 'expandedRowsChange',
      },
      {
        description: '行选择状态变化时触发',
        type: 'selectionChange',
      },
      {
        description: '点击数据行时触发',
        type: 'rowClick',
      },
    ],
    attribute: [
      // ==================== 基础信息 ====================
      {
        bindable: false,
        changeSync: true,
        description:
          '可视化新增、删除、拖拽排序表格列，配置列宽/对齐/固定/排序/筛选，并可为任意列开启独立的画布子插槽',
        field: 'props.columns',
        group: '基础信息',
        label: '列配置',
        layout: 'vertical',
        type: 'AigenTableColumnsEditor',
      },
      {
        description:
          '编辑静态 JSON 数组数据，或点击右侧 >_ 绑定页面状态变量（如 state.list）',
        field: 'props.dataSource',
        group: '基础信息',
        label: '数据源',
        props: {
          language: 'json',
          title: '编辑表格数据源 (JSON 数组)',
        },
        type: 'AigenCodeModal',
      },
      {
        description: '表格行数据的唯一主键字段名，默认为 id',
        field: 'props.rowKey',
        group: '基础信息',
        label: '行主键',
        props: {
          placeholder: 'id',
        },
        type: 'input',
      },
      {
        description: '树形结构展示时指定子节点的字段名，默认为 children',
        field: 'props.childrenColumnName',
        group: '基础信息',
        label: '树形子字段',
        props: {
          placeholder: 'children',
        },
        type: 'input',
      },
      {
        description: '树形结构展示时每层级的缩进像素宽度',
        field: 'props.indentSize',
        group: '基础信息',
        label: '树形缩进',
        props: {
          min: 0,
          placeholder: '15',
        },
        type: 'number',
      },

      // ==================== 外观与布局 ====================
      {
        description: '设置表格单元格的紧凑程度与内边距规格',
        field: 'props.size',
        group: '外观与布局',
        label: '尺寸',
        props: {
          allowClear: true,
          options: [
            { label: 'large', value: 'large' },
            { label: 'middle', value: 'middle' },
            { label: 'small', value: 'small' },
          ],
        },
        type: 'select',
      },
      {
        description:
          '设置表格列宽的布局分配算法（fixed 固定列宽 / auto 自适应）',
        field: 'props.tableLayout',
        group: '外观与布局',
        label: '表格布局',
        props: {
          allowClear: true,
          options: [
            { label: 'auto (自适应)', value: 'auto' },
            { label: 'fixed (固定列宽)', value: 'fixed' },
          ],
        },
        type: 'select',
      },
      {
        description: '是否展示外边框和列边框',
        field: 'props.bordered',
        group: '外观与布局',
        label: '显示边框',
        type: 'switch',
      },
      {
        description: '是否显示表格表头行',
        field: 'props.showHeader',
        group: '外观与布局',
        label: '显示表头',
        type: 'switch',
      },
      {
        description: '滚动页面时是否启用粘性定位表头与水平滚动条',
        field: 'props.sticky',
        group: '外观与布局',
        label: '粘性表头',
        type: 'switch',
      },
      {
        description: '设置表格文字排版方向（从左到右 / 从右到左）',
        field: 'props.direction',
        group: '外观与布局',
        label: '文本方向',
        props: {
          allowClear: true,
          options: [
            { label: 'ltr (从左到右)', value: 'ltr' },
            { label: 'rtl (从右到左)', value: 'rtl' },
          ],
        },
        type: 'select',
      },
      {
        description: '数据为空时展示的默认提示文案',
        field: 'props.emptyText',
        group: '外观与布局',
        label: '空数据文案',
        props: {
          placeholder: '暂无数据',
        },
        type: 'input',
      },
      {
        description: '自定义表格行的 CSS 类名，支持通过 >_ 绑定回调函数',
        field: 'props.rowClassName',
        group: '外观与布局',
        label: '行类名',
        props: {
          placeholder: '自定义 class 名',
        },
        type: 'input',
      },

      // ==================== 分页配置 ====================
      {
        description: '是否开启内置底部分页器（关闭则展示全部数据）',
        field: 'props.pagination',
        group: '分页配置',
        label: '启用分页',
        type: 'switch',
      },
      {
        description: '受控当前页码（配合 >_ 可绑定页面状态变量）',
        field: 'props.paginationConfig.current',
        group: '分页配置',
        label: '当前页码',
        props: {
          min: 1,
          placeholder: '1',
        },
        show: ({ values }) => values?.props?.pagination !== false,
        type: 'number',
      },
      {
        description: '每页展示的数据条数',
        field: 'props.paginationConfig.pageSize',
        group: '分页配置',
        label: '每页条数',
        props: {
          min: 1,
          placeholder: '10',
        },
        show: ({ values }) => values?.props?.pagination !== false,
        type: 'number',
      },
      {
        description: '数据总条数（服务端分页时通过 >_ 绑定接口返回总数）',
        field: 'props.paginationConfig.total',
        group: '分页配置',
        label: '数据总数',
        props: {
          min: 0,
          placeholder: '自动计算',
        },
        show: ({ values }) => values?.props?.pagination !== false,
        type: 'number',
      },
      {
        description: '分页器的尺寸规格',
        field: 'props.paginationConfig.size',
        group: '分页配置',
        label: '分页尺寸',
        props: {
          allowClear: true,
          options: [
            { label: 'default (标准)', value: 'default' },
            { label: 'small (迷你)', value: 'small' },
          ],
        },
        show: ({ values }) => values?.props?.pagination !== false,
        type: 'select',
      },
      {
        description: '分页器在表格容器中的停靠位置',
        field: 'props.paginationConfig.position',
        group: '分页配置',
        label: '分页位置',
        props: {
          allowClear: true,
          options: [
            { label: 'bottomRight', value: 'bottomRight' },
            { label: 'bottomCenter', value: 'bottomCenter' },
            { label: 'bottomLeft', value: 'bottomLeft' },
            { label: 'topRight', value: 'topRight' },
            { label: 'topCenter', value: 'topCenter' },
            { label: 'topLeft', value: 'topLeft' },
          ],
        },
        show: ({ values }) => values?.props?.pagination !== false,
        type: 'select',
      },
      {
        description: '是否展示 pageSize 切换下拉框',
        field: 'props.paginationConfig.showSizeChanger',
        group: '分页配置',
        label: '切换每页条数',
        show: ({ values }) => values?.props?.pagination !== false,
        type: 'switch',
      },
      {
        description: '是否显示快速跳转至某页输入框',
        field: 'props.paginationConfig.showQuickJumper',
        group: '分页配置',
        label: '快速跳转',
        show: ({ values }) => values?.props?.pagination !== false,
        type: 'switch',
      },
      {
        description: '是否以简洁模式展示分页器',
        field: 'props.paginationConfig.simple',
        group: '分页配置',
        label: '简洁分页',
        show: ({ values }) => values?.props?.pagination !== false,
        type: 'switch',
      },
      {
        description: '只有一页数据时是否自动隐藏分页器',
        field: 'props.paginationConfig.hideOnSinglePage',
        group: '分页配置',
        label: '单页隐藏',
        show: ({ values }) => values?.props?.pagination !== false,
        type: 'switch',
      },

      // ==================== 行选择 ====================
      {
        description: '开启后在表格左侧生成复选框或单选框选择列',
        field: 'props.rowSelectionEnabled',
        group: '行选择',
        label: '启用行选择',
        type: 'switch',
      },
      {
        description: '多选（checkbox）或单选（radio）',
        field: 'props.rowSelectionConfig.type',
        group: '行选择',
        label: '选择模式',
        props: {
          options: [
            { label: '多选 (checkbox)', value: 'checkbox' },
            { label: '单选 (radio)', value: 'radio' },
          ],
        },
        show: ({ values }) => Boolean(values?.props?.rowSelectionEnabled),
        type: 'select',
      },
      {
        description: '自定义选择列的宽度（如 48）',
        field: 'props.rowSelectionConfig.columnWidth',
        group: '行选择',
        label: '选择列宽',
        props: {
          placeholder: '如 48',
        },
        show: ({ values }) => Boolean(values?.props?.rowSelectionEnabled),
        type: 'input',
      },
      {
        description: '自定义选择列的表头标题文本',
        field: 'props.rowSelectionConfig.columnTitle',
        group: '行选择',
        label: '选择列表头',
        props: {
          placeholder: '默认复选框',
        },
        show: ({ values }) => Boolean(values?.props?.rowSelectionEnabled),
        type: 'input',
      },
      {
        description: '是否将选择列固定在表格左侧',
        field: 'props.rowSelectionConfig.fixed',
        group: '行选择',
        label: '固定选择列',
        props: {
          allowClear: true,
          options: [
            { label: '不固定', value: '' },
            { label: '固定左侧', value: 'left' },
          ],
        },
        show: ({ values }) => Boolean(values?.props?.rowSelectionEnabled),
        type: 'select',
      },
      {
        description: '隐藏表头的全选勾选框',
        field: 'props.rowSelectionConfig.hideSelectAll',
        group: '行选择',
        label: '隐藏全选',
        show: ({ values }) => Boolean(values?.props?.rowSelectionEnabled),
        type: 'switch',
      },
      {
        description: '当数据被删除或翻页时仍保留已选中的 rowKey',
        field: 'props.rowSelectionConfig.preserveSelectedRowKeys',
        group: '行选择',
        label: '保留跨页选中',
        show: ({ values }) => Boolean(values?.props?.rowSelectionEnabled),
        type: 'switch',
      },
      {
        description: '树形数据选择时父子节点选中状态不再关联',
        field: 'props.rowSelectionConfig.checkStrictly',
        group: '行选择',
        label: '父子严格独立',
        show: ({ values }) => Boolean(values?.props?.rowSelectionEnabled),
        type: 'switch',
      },
      {
        description: '指定默认或受控选中的行 key 数组（支持 >_ 变量绑定）',
        field: 'props.rowSelectionConfig.selectedRowKeys',
        group: '行选择',
        label: '选中行 Keys',
        props: {
          language: 'json',
          title: '编辑选中行 Keys (JSON 数组)',
        },
        show: ({ values }) => Boolean(values?.props?.rowSelectionEnabled),
        type: 'AigenCodeModal',
      },

      // ==================== 滚动与固定 ====================
      {
        description:
          '设置横向滚动宽度（如 1200 或 max-content），固定列需设置此项',
        field: 'props.scroll.x',
        group: '滚动与固定',
        label: '横向滚动宽',
        props: {
          placeholder: '如 1200 或 max-content',
        },
        type: 'input',
      },
      {
        description: '设置纵向内容区滚动高度（如 360），表头将自动固定',
        field: 'props.scroll.y',
        group: '滚动与固定',
        label: '纵向滚动高',
        props: {
          placeholder: '如 360',
        },
        type: 'input',
      },
      {
        description: '分页、排序或筛选变化后是否自动滚动回表格顶部第一行',
        field: 'props.scroll.scrollToFirstRowOnChange',
        group: '滚动与固定',
        label: '切换回顶部',
        type: 'switch',
      },

      // ==================== 展开与树形 ====================
      {
        description: '初始渲染时是否默认展开所有可展开行',
        field: 'props.defaultExpandAllRows',
        group: '展开与树形',
        label: '默认展开全部',
        type: 'switch',
      },
      {
        description: '点击整行时是否同时触发展开/收起',
        field: 'props.expandRowByClick',
        group: '展开与树形',
        label: '点击行展开',
        type: 'switch',
      },
      {
        description: '是否在表格中展示展开按钮所在列',
        field: 'props.showExpandColumn',
        group: '展开与树形',
        label: '显示展开列',
        type: 'switch',
      },
      {
        description: '展开按钮所在列的像素宽度',
        field: 'props.expandColumnWidth',
        group: '展开与树形',
        label: '展开列宽',
        props: {
          min: 24,
          placeholder: '48',
        },
        type: 'number',
      },
      {
        description: '是否将展开控制列固定在左侧或右侧',
        field: 'props.expandFixed',
        group: '展开与树形',
        label: '固定展开列',
        props: {
          allowClear: true,
          options: [
            { label: '不固定', value: '' },
            { label: '固定左侧', value: 'left' },
            { label: '固定右侧', value: 'right' },
          ],
        },
        type: 'select',
      },
      {
        description: '受控展开行的 rowKey 数组（支持 >_ 变量绑定）',
        field: 'props.expandedRowKeys',
        group: '展开与树形',
        label: '展开行 Keys',
        props: {
          language: 'json',
          title: '编辑展开行 Keys (JSON 数组)',
        },
        type: 'AigenCodeModal',
      },

      // ==================== 排序与交互 ====================
      {
        description: '是否显示加载中遮罩，支持绑定表达式',
        field: 'props.loading',
        group: '排序与交互',
        label: '加载状态',
        type: 'switch',
      },
      {
        description: '鼠标悬停可排序表头时是否展示下一步排序提示气泡',
        field: 'props.showSorterTooltip',
        group: '排序与交互',
        label: '排序提示气泡',
        type: 'switch',
      },
      {
        description: '全局支持的排序顺序循环方向',
        field: 'props.sortDirections',
        group: '排序与交互',
        label: '排序方向',
        props: {
          allowClear: true,
          options: [
            { label: '升序 / 降序', value: '["ascend","descend"]' },
            { label: '降序 / 升序', value: '["descend","ascend"]' },
            { label: '仅升序', value: '["ascend"]' },
            { label: '仅降序', value: '["descend"]' },
          ],
        },
        type: 'select',
      },

      // ==================== 校验与限制 ====================
      {
        description: '是否在页面渲染时隐藏该表格',
        field: 'props.hidden',
        group: '校验与限制',
        label: '隐藏',
        type: 'switch',
      },
    ],
    event: [
      {
        description: '分页、排序或筛选变化时',
        type: 'change',
      },
      {
        description: '拖拽调整列宽时',
        type: 'resizeColumn',
      },
      {
        description: '点击行展开图标时',
        type: 'expand',
      },
      {
        description: '展开行变化时',
        type: 'expandedRowsChange',
      },
      {
        description: '行选择变化时',
        type: 'selectionChange',
      },
      {
        description: '点击数据行时',
        type: 'rowClick',
      },
    ],
    slots: {
      emptyText: {
        description: '自定义数据为空时的空状态内容',
        label: '空状态插槽',
      },
      expandedRowRender: {
        description: '自定义可展开行的展开内容区域（支持 row/record 变量）',
        label: '展开行插槽',
      },
      footer: {
        description: '表格底部总结或操作栏区域',
        label: '表格尾部插槽',
      },
      summary: {
        description: '表格底部统计总结栏区域',
        label: '总结栏插槽',
      },
      title: {
        description: '表格顶部标题或工具栏区域',
        label: '表格标题插槽',
      },
    },
  },
  defaultSchema: {
    field: 'table',
    input: false,
    label: '数据表格',
    props: {
      bordered: false,
      columns: [
        {
          align: 'left',
          columnType: 'normal',
          customSlot: false,
          dataIndex: 'name',
          key: 'name',
          title: '姓名',
        },
        {
          align: 'center',
          columnType: 'normal',
          customSlot: false,
          dataIndex: 'age',
          key: 'age',
          sorter: true,
          title: '年龄',
          width: 90,
        },
        {
          align: 'left',
          columnType: 'normal',
          customSlot: false,
          dataIndex: 'address',
          ellipsis: true,
          key: 'address',
          title: '地址',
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
          address: '北京市朝阳区建国路 88 号',
          age: 28,
          id: '1',
          name: '张三',
        },
        {
          address: '上海市浦东新区陆家嘴环路 100 号',
          age: 32,
          id: '2',
          name: '李四',
        },
      ],
      indentSize: 15,
      pagination: true,
      paginationConfig: {
        hideOnSinglePage: false,
        pageSize: 10,
        position: 'bottomRight',
        showQuickJumper: false,
        showSizeChanger: false,
        simple: false,
        size: 'default',
      },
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
    type: 'table',
  },
  groupName: '数据展示',
  icon: 'icon--aigen--width-normal-outline',
  sort: 950,
} as ComponentConfigModel;
