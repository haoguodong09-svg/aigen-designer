import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  component: () => import('./empty.vue'),
  config: {
    attribute: [
      {
        description: '空状态图标下方展示的提示文案',
        field: 'props.description',
        group: '基础信息',
        label: '描述文案',
        type: 'input',
      },
      {
        description: '选择内置标准插图或简约风格插图',
        field: 'props.imageStyleType',
        group: '外观与布局',
        label: '图标风格',
        props: {
          options: [
            { label: '默认插图 (default)', value: 'default' },
            { label: '简约风格 (simple)', value: 'simple' },
          ],
        },
        type: 'select',
      },
      {
        description: '是否在页面渲染时隐藏该空状态占位',
        field: 'props.hidden',
        group: '校验与限制',
        label: '隐藏',
        type: 'switch',
      },
    ],
  },
  defaultSchema: {
    label: '空状态',
    props: {
      description: '暂无数据',
      imageStyleType: 'default',
    },
    type: 'empty',
  },
  groupName: '数据展示',
  icon: 'icon--aigen--imagesmode-outline-rounded',
  sort: 1010,
} as ComponentConfigModel;
