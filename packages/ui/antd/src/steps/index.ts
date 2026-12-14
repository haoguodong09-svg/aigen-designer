import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  component: () => import('./steps.vue'),
  config: {
    action: [
      {
        description: '点击切换当前步骤时触发',
        type: 'change',
      },
    ],
    attribute: [
      {
        description: '当前所处步骤索引（从 0 开始，支持 >_ 绑定变量）',
        field: 'props.current',
        group: '基础信息',
        label: '当前步骤',
        props: {
          min: 0,
        },
        type: 'number',
      },
      {
        description:
          '步骤条节点数据（[{ title, description, subTitle }]），支持 >_ 绑定页面变量',
        field: 'props.items',
        group: '基础信息',
        label: '步骤配置',
        props: {
          language: 'json',
          title: '编辑步骤配置 (JSON 数组)',
        },
        type: 'AigenCodeModal',
      },
      {
        description: '步骤条排列方向（水平 / 垂直）',
        field: 'props.direction',
        group: '外观与状态',
        label: '排列方向',
        props: {
          options: [
            { label: '水平 (horizontal)', value: 'horizontal' },
            { label: '垂直 (vertical)', value: 'vertical' },
          ],
        },
        type: 'select',
      },
      {
        description: '步骤条尺寸规格',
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
        description: '当前步骤的展示状态',
        field: 'props.status',
        group: '外观与状态',
        label: '当前状态',
        props: {
          allowClear: true,
          options: [
            { label: '等待 (wait)', value: 'wait' },
            { label: '进行中 (process)', value: 'process' },
            { label: '完成 (finish)', value: 'finish' },
            { label: '错误 (error)', value: 'error' },
          ],
        },
        type: 'select',
      },
      {
        description: '是否启用点状步骤条风格',
        field: 'props.progressDot',
        group: '外观与状态',
        label: '点状风格',
        type: 'switch',
      },
      {
        description: '是否在页面渲染时隐藏该步骤条',
        field: 'props.hidden',
        group: '校验与限制',
        label: '隐藏',
        type: 'switch',
      },
    ],
    event: [
      {
        description: '点击切换步骤时',
        type: 'change',
      },
    ],
  },
  defaultSchema: {
    label: '步骤条',
    props: {
      current: 1,
      direction: 'horizontal',
      progressDot: false,
      size: 'default',
      status: 'process',
      items: [
        { description: '填写基本信息', title: '已完成' },
        { description: '核对配置内容', title: '进行中' },
        { description: '提交并生效', title: '待处理' },
      ],
    },
    type: 'steps',
  },
  groupName: '导航',
  icon: 'icon--aigen--sliders',
  sort: 970,
} as ComponentConfigModel;
