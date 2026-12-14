import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  component: () => import('./statistic.vue'),
  config: {
    attribute: [
      {
        description: '统计指标的标题文本',
        field: 'props.title',
        group: '基础信息',
        label: '指标标题',
        type: 'input',
      },
      {
        description: '展示的数值内容（支持 >_ 绑定页面状态变量）',
        field: 'props.value',
        group: '基础信息',
        label: '统计数值',
        type: 'input',
      },
      {
        description: '数值的前缀字符（如 ¥ 或 $）',
        field: 'props.prefix',
        group: '外观与格式',
        label: '数值前缀',
        type: 'input',
      },
      {
        description: '数值的后缀单位（如 %、元、单）',
        field: 'props.suffix',
        group: '外观与格式',
        label: '数值后缀',
        type: 'input',
      },
      {
        description: '数值显示的小数位数精度',
        field: 'props.precision',
        group: '外观与格式',
        label: '小数位数',
        props: {
          max: 6,
          min: 0,
        },
        type: 'number',
      },
      {
        description: '千分位分隔符，默认为逗号 ,',
        field: 'props.groupSeparator',
        group: '外观与格式',
        label: '千分位符',
        props: {
          placeholder: ',',
        },
        type: 'input',
      },
      {
        description: '是否展示加载中的占位骨架屏',
        field: 'props.loading',
        group: '校验与限制',
        label: '加载状态',
        type: 'switch',
      },
      {
        description: '是否在页面渲染时隐藏该统计数值',
        field: 'props.hidden',
        group: '校验与限制',
        label: '隐藏',
        type: 'switch',
      },
    ],
  },
  defaultSchema: {
    label: '统计数值',
    props: {
      groupSeparator: ',',
      loading: false,
      precision: 2,
      prefix: '¥',
      title: '今日销售额',
      value: 112_893.5,
    },
    type: 'statistic',
  },
  groupName: '数据展示',
  icon: 'icon--aigen--info',
  sort: 980,
} as ComponentConfigModel;
