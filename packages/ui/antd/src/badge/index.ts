import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  component: () => import('./badge.vue'),
  config: {
    attribute: [
      {
        description: '展示的数字徽标值（支持 >_ 绑定变量）',
        field: 'props.count',
        group: '基础信息',
        label: '徽标数值',
        props: {
          min: 0,
        },
        type: 'number',
      },
      {
        description: '不展示数字，仅显示一个小红点',
        field: 'props.dot',
        group: '基础信息',
        label: '仅展示圆点',
        type: 'switch',
      },
      {
        description: '设置徽标为独立状态点样式（设置后展示状态圆点与文本）',
        field: 'props.status',
        group: '外观与状态',
        label: '状态点',
        props: {
          allowClear: true,
          options: [
            { label: '成功 (success)', value: 'success' },
            { label: '进行中 (processing)', value: 'processing' },
            { label: '默认 (default)', value: 'default' },
            { label: '错误 (error)', value: 'error' },
            { label: '警告 (warning)', value: 'warning' },
          ],
        },
        type: 'select',
      },
      {
        description: '配合状态点显示的状态文本',
        field: 'props.text',
        group: '外观与状态',
        label: '状态文本',
        type: 'input',
      },
      {
        description: '自定义小圆点或徽标的背景颜色',
        field: 'props.color',
        group: '外观与状态',
        label: '自定义颜色',
        type: 'color-picker',
      },
      {
        description: '展示封顶的数字值，超出后显示为 N+',
        field: 'props.overflowCount',
        group: '校验与限制',
        label: '封顶数值',
        props: {
          min: 1,
        },
        type: 'number',
      },
      {
        description: '当数值为 0 时是否仍然显示徽标',
        field: 'props.showZero',
        group: '校验与限制',
        label: '零值显示',
        type: 'switch',
      },
      {
        description: '是否在页面渲染时隐藏该徽标',
        field: 'props.hidden',
        group: '校验与限制',
        label: '隐藏',
        type: 'switch',
      },
    ],
  },
  defaultSchema: {
    label: '徽标数',
    props: {
      count: 5,
      dot: false,
      overflowCount: 99,
      showZero: false,
    },
    type: 'badge',
    children: [],
  },
  editConstraints: {
    inline: true,
  },
  groupName: '数据展示',
  icon: 'icon--aigen--error-outline-rounded',
  sort: 990,
} as ComponentConfigModel;
