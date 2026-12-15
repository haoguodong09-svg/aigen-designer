import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  component: () => import('./row'),
  config: {
    attribute: [
      {
        field: 'props.align',
        label: '垂直对齐方式',
        props: {
          options: [
            {
              label: 'top',
              value: 'top',
            },
            {
              label: 'middle',
              value: 'middle',
            },
            {
              label: 'bottom',
              value: 'bottom',
            },
          ],
          style: { width: '100%' },
        },
        type: 'select',
      },
      {
        field: 'props.justify',
        label: '水平排列方式',
        props: {
          options: [
            {
              label: 'start',
              value: 'start',
            },
            {
              label: 'end',
              value: 'end',
            },
            {
              label: 'center',
              value: 'center',
            },
            {
              label: 'space-around',
              value: 'space-around',
            },
            {
              label: 'space-between',
              value: 'space-between',
            },
          ],
          style: { width: '100%' },
        },
        type: 'select',
      },
      {
        field: 'props.gutter',
        label: '栅格间距',
        type: 'number',
      },
      {
        bindable: false,
        description: '快速切换常用栅格分栏比例预设',
        field: 'children',
        group: '基础信息',
        label: '分栏预设',
        type: 'AigenRowPresetEditor',
      },
      {
        bindable: false,
        field: 'children',
        group: '基础信息',
        label: '列编辑',
        layout: 'vertical',
        type: 'AigenColEditor',
      },
      {
        field: 'props.wrap',
        label: '不自动换行',
        props: {
          checkedValue: false,
          unCheckedValue: true,
        },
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
    label: '栅格布局',
    props: {
      gutter: 12,
    },
    type: 'row',
    children: [
      {
        type: 'col',
        children: [],
        props: {
          span: 12,
        },
      },
      {
        type: 'col',
        children: [],
        props: {
          span: 12,
        },
      },
    ],
  },
  editConstraints: {
    childImmovable: true,
    childWhitelist: ['col'],
  },
  groupName: '布局',
  icon: 'icon--aigen--width-normal-outline',
  sort: 800,
} as ComponentConfigModel;
