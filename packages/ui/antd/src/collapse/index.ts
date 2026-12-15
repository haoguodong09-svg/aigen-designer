import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  component: () => import('./collapse'),
  config: {
    action: [
      {
        description: '切换展开面板时触发',
        type: 'change',
      },
    ],
    attribute: [
      {
        description: '新增、删除、排序或重命名折叠面板子项',
        field: 'children',
        group: '基础信息',
        label: '面板项管理',
        layout: 'vertical',
        props: {
          itemType: 'collapse-item',
        },
        type: 'AigenTabPaneEditor',
      },
      {
        description: '开启手风琴模式，同时只允许展开一个面板',
        field: 'props.accordion',
        group: '交互与外观',
        label: '手风琴模式',
        type: 'switch',
      },
      {
        description: '是否显示边框风格',
        field: 'props.bordered',
        group: '交互与外观',
        label: '显示边框',
        type: 'switch',
      },
      {
        description: '使折叠面板背景透明且无边框',
        field: 'props.ghost',
        group: '交互与外观',
        label: '幽灵模式',
        type: 'switch',
      },
      {
        description: '设置展开箭头图标在标题栏的位置',
        field: 'props.expandIconPosition',
        group: '交互与外观',
        label: '图标位置',
        props: {
          options: [
            { label: '左侧 (start)', value: 'start' },
            { label: '右侧 (end)', value: 'end' },
          ],
        },
        type: 'select',
      },
      {
        description: '是否在页面渲染时隐藏整个折叠面板',
        field: 'props.hidden',
        group: '校验与限制',
        label: '隐藏',
        type: 'switch',
      },
    ],
    event: [
      {
        description: '切换展开面板时',
        type: 'change',
      },
    ],
  },
  defaultSchema: {
    label: '折叠面板',
    props: {
      accordion: false,
      bordered: true,
      expandIconPosition: 'start',
      ghost: false,
    },
    type: 'collapse',
    children: [
      {
        children: [],
        id: 'collapse_panel_1',
        label: '面板1',
        type: 'collapse-item',
      },
      {
        children: [],
        id: 'collapse_panel_2',
        label: '面板2',
        type: 'collapse-item',
      },
    ],
  },
  editConstraints: {
    childImmovable: true,
    childWhitelist: ['collapse-item'],
  },
  groupName: '布局',
  icon: 'icon--aigen--layout-tabs',
  sort: 720,
} as ComponentConfigModel;
