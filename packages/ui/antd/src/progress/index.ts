import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  component: async () => (await import('ant-design-vue')).Progress,
  config: {
    attribute: [
      {
        description: '进度条当前百分比数值（0-100，支持 >_ 绑定变量）',
        field: 'props.percent',
        group: '基础信息',
        label: '百分比',
        props: {
          max: 100,
          min: 0,
        },
        type: 'number',
      },
      {
        description: '进度条展现形态（条形 / 环形 / 仪表盘）',
        field: 'props.type',
        group: '外观与状态',
        label: '进度类型',
        props: {
          options: [
            { label: '条形 (line)', value: 'line' },
            { label: '环形 (circle)', value: 'circle' },
            { label: '仪表盘 (dashboard)', value: 'dashboard' },
          ],
        },
        type: 'select',
      },
      {
        description: '进度条当前状态样式',
        field: 'props.status',
        group: '外观与状态',
        label: '状态',
        props: {
          allowClear: true,
          options: [
            { label: '默认 (normal)', value: 'normal' },
            { label: '进行动画 (active)', value: 'active' },
            { label: '成功 (success)', value: 'success' },
            { label: '异常 (exception)', value: 'exception' },
          ],
        },
        type: 'select',
      },
      {
        description: '进度条尺寸规格',
        field: 'props.size',
        group: '外观与状态',
        label: '尺寸',
        props: {
          allowClear: true,
          options: [
            { label: 'default', value: 'default' },
            { label: 'small', value: 'small' },
          ],
        },
        type: 'select',
      },
      {
        description: '进度条线条粗细（px）',
        field: 'props.strokeWidth',
        group: '外观与状态',
        label: '线条宽度',
        props: {
          min: 1,
        },
        type: 'number',
      },
      {
        description: '自定义进度条色彩',
        field: 'props.strokeColor',
        group: '外观与状态',
        label: '进度颜色',
        type: 'color-picker',
      },
      {
        description: '是否展示百分比数值或状态图标',
        field: 'props.showInfo',
        group: '外观与状态',
        label: '显示信息',
        type: 'switch',
      },
      {
        description: '是否在页面渲染时隐藏该进度条',
        field: 'props.hidden',
        group: '校验与限制',
        label: '隐藏',
        type: 'switch',
      },
    ],
  },
  defaultSchema: {
    label: '进度条',
    props: {
      percent: 65,
      showInfo: true,
      status: 'active',
      type: 'line',
    },
    type: 'progress',
  },
  groupName: '反馈',
  icon: 'icon--aigen--sliders',
  sort: 910,
} as ComponentConfigModel;
