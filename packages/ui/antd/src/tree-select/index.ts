import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  bindModel: 'value',
  component: async () => (await import('ant-design-vue')).TreeSelect,
  config: {
    action: [
      {
        description: '选中树节点值发生变化时触发',
        type: 'change',
      },
    ],
    attribute: [
      {
        description: '表单提交时的数据字段名',
        field: 'field',
        group: '基础信息',
        label: '数据字段',
        type: 'AigenField',
      },
      {
        description: '表单项左侧显示的标题文本',
        field: 'label',
        group: '基础信息',
        label: '标题',
        type: 'input',
      },
      {
        description: '未选择任何项时显示的占位提示文本',
        field: 'props.placeholder',
        group: '基础信息',
        label: '占位提示',
        type: 'input',
      },
      {
        description:
          '树节点选项数据（[{ title, value, children }]），支持 >_ 绑定页面变量',
        field: 'props.treeData',
        group: '基础信息',
        label: '树形选项',
        props: {
          language: 'json',
          title: '编辑树选择数据 (JSON 数组)',
        },
        type: 'AigenCodeModal',
      },
      {
        description: '设置树选择输入框尺寸规格',
        field: 'props.size',
        group: '外观与交互',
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
        description: '是否允许选择多个树节点',
        field: 'props.multiple',
        group: '外观与交互',
        label: '支持多选',
        type: 'switch',
      },
      {
        description: '是否在下拉树节点前展示复选框',
        field: 'props.treeCheckable',
        group: '外观与交互',
        label: '显示勾选框',
        type: 'switch',
      },
      {
        description: '是否允许输入关键字搜索过滤树节点',
        field: 'props.showSearch',
        group: '外观与交互',
        label: '支持搜索',
        type: 'switch',
      },
      {
        description: '展开下拉框时是否默认展开所有树节点',
        field: 'props.treeDefaultExpandAll',
        group: '外观与交互',
        label: '默认全展开',
        type: 'switch',
      },
      {
        description: '是否显示清除按钮',
        field: 'props.allowClear',
        group: '外观与交互',
        label: '可清除',
        type: 'switch',
      },
      {
        description: '是否禁用树选择组件',
        field: 'props.disabled',
        group: '校验与限制',
        label: '禁用',
        type: 'switch',
      },
      {
        description: '是否在页面渲染时隐藏该树选择组件',
        field: 'props.hidden',
        group: '校验与限制',
        label: '隐藏',
        type: 'switch',
      },
      {
        description: '表单校验规则配置',
        field: 'rules',
        group: '校验与限制',
        label: '校验规则',
        layout: 'vertical',
        type: 'AigenRuleEditor',
      },
    ],
    event: [
      {
        description: '选中值变化时',
        type: 'change',
      },
    ],
  },
  defaultSchema: {
    field: 'treeSelect',
    input: true,
    label: '树选择',
    props: {
      allowClear: true,
      multiple: false,
      placeholder: '请选择',
      showSearch: true,
      style: { width: '100%' },
      treeCheckable: false,
      treeData: [
        {
          title: '研发中心',
          value: 'rd',
          children: [
            { title: '前端架构组', value: 'fe' },
            { title: '后端服务组', value: 'be' },
          ],
        },
        {
          title: '产品中心',
          value: 'pd',
          children: [{ title: '体验设计组', value: 'ux' }],
        },
      ],
      treeDefaultExpandAll: true,
    },
    type: 'tree-select',
  },
  groupName: '表单',
  icon: 'icon--aigen--account-tree-outline-rounded',
  sort: 865,
} as ComponentConfigModel;
