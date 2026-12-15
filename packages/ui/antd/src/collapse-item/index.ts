import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  component: () => import('./collapseItem'),
  config: {
    attribute: [
      {
        description: '折叠面板子项的标题文本',
        field: 'label',
        group: '基础信息',
        label: '面板标题',
        type: 'input',
      },
      {
        description: '面板右侧自定义额外描述文本',
        field: 'props.extra',
        group: '基础信息',
        label: '附加文本',
        type: 'input',
      },
      {
        description: '隐藏后无法点击展开，等价于禁用面板项',
        field: 'props.collapsible',
        group: '校验与限制',
        label: '折叠触发',
        props: {
          allowClear: true,
          options: [
            { label: '整行可点 (header)', value: 'header' },
            { label: '仅图标可点 (icon)', value: 'icon' },
            { label: '禁用 (disabled)', value: 'disabled' },
          ],
        },
        type: 'select',
      },
      {
        description: '是否展示当前面板前的展开箭头图标',
        field: 'props.showArrow',
        group: '外观与布局',
        label: '显示箭头',
        type: 'switch',
      },
    ],
  },
  defaultSchema: {
    label: '面板项',
    props: {
      showArrow: true,
    },
    type: 'collapse-item',
    children: [],
  },
  editConstraints: {
    immovable: true,
    preserveDropBox: true,
    parentWhitelist: ['collapse'],
  },
  icon: 'icon--aigen--layout-tabs',
} as ComponentConfigModel;
