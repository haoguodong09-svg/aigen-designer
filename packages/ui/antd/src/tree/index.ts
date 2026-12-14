import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  component: () => import('./tree.vue'),
  config: {
    action: [
      {
        description: '点击树节点选中时触发',
        type: 'select',
      },
      {
        description: '点击复选框勾选树节点时触发',
        type: 'check',
      },
      {
        description: '展开或收起树节点时触发',
        type: 'expand',
      },
    ],
    attribute: [
      {
        description:
          '树节点数据（[{ title, key, children }]），支持 >_ 绑定页面变量',
        field: 'props.treeData',
        group: '基础信息',
        label: '树形数据',
        props: {
          language: 'json',
          title: '编辑树形数据 (JSON 数组)',
        },
        type: 'AigenCodeModal',
      },
      {
        description: '节点前是否展示复选框',
        field: 'props.checkable',
        group: '交互与外观',
        label: '显示复选框',
        type: 'switch',
      },
      {
        description: '是否在父子节点之间显示连接线',
        field: 'props.showLine',
        group: '交互与外观',
        label: '显示连接线',
        type: 'switch',
      },
      {
        description: '是否默认展开全部树节点',
        field: 'props.defaultExpandAll',
        group: '交互与外观',
        label: '默认全展开',
        type: 'switch',
      },
      {
        description: '是否将节点撑满整行宽度',
        field: 'props.blockNode',
        group: '交互与外观',
        label: '整行占据',
        type: 'switch',
      },
      {
        description: '是否允许同时选中多个树节点',
        field: 'props.multiple',
        group: '交互与外观',
        label: '支持多选',
        type: 'switch',
      },
      {
        description: '是否禁用整棵树的交互',
        field: 'props.disabled',
        group: '校验与限制',
        label: '禁用',
        type: 'switch',
      },
      {
        description: '是否在页面渲染时隐藏该树形控件',
        field: 'props.hidden',
        group: '校验与限制',
        label: '隐藏',
        type: 'switch',
      },
    ],
    event: [
      {
        description: '点击树节点时',
        type: 'select',
      },
      {
        description: '勾选复选框时',
        type: 'check',
      },
      {
        description: '展开/收起节点时',
        type: 'expand',
      },
    ],
  },
  defaultSchema: {
    label: '树形控件',
    props: {
      blockNode: false,
      checkable: true,
      defaultExpandAll: true,
      multiple: false,
      showLine: false,
      treeData: [
        {
          key: '0-0',
          title: '技术中心',
          children: [
            { key: '0-0-0', title: '前端研发部' },
            { key: '0-0-1', title: '后端研发部' },
          ],
        },
        {
          key: '0-1',
          title: '产品设计部',
          children: [{ key: '0-1-0', title: '用户体验组' }],
        },
      ],
    },
    type: 'tree',
  },
  groupName: '数据展示',
  icon: 'icon--aigen--account-tree-outline-rounded',
  sort: 1020,
} as ComponentConfigModel;
