import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  component: () => import('./collapse'),
  config: {
    attribute: [
      {
        field: 'children',
        label: '面板项管理',
        layout: 'vertical',
        props: {
          itemType: 'collapse-item',
        },
        type: 'AigenTabPaneEditor',
      },
      {
        field: 'props.accordion',
        label: '手风琴模式',
        type: 'switch',
      },
      {
        field: 'props.hidden',
        label: '隐藏',
        type: 'switch',
      },
    ],
  },
  defaultSchema: {
    label: '折叠面板',
    props: {
      accordion: false,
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
