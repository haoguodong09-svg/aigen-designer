import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  bindModel: 'value',
  component: async () => (await import('ant-design-vue')).Rate,
  config: {
    action: [
      {
        description: '评分值发生变化时触发',
        type: 'change',
      },
    ],
    attribute: [
      {
        description: '表单提交时的数据字段名',
        field: 'field',
        group: '基础信息',
        label: '数据字段',
        type: 'AigenField',
      },
      {
        description: '表单项左侧显示的标题文本',
        field: 'label',
        group: '基础信息',
        label: '标题',
        type: 'input',
      },
      {
        description: '初始默认评分星数',
        field: 'props.defaultValue',
        group: '基础信息',
        label: '默认值',
        props: {
          min: 0,
          step: 0.5,
        },
        type: 'number',
      },
      {
        description: '总星级数量（默认 5 星）',
        field: 'props.count',
        group: '外观与交互',
        label: '星级总数',
        props: {
          max: 10,
          min: 1,
        },
        type: 'number',
      },
      {
        description: '是否允许选择半星',
        field: 'props.allowHalf',
        group: '外观与交互',
        label: '允许半星',
        type: 'switch',
      },
      {
        description: '再次点击已选星级时是否允许清空评分',
        field: 'props.allowClear',
        group: '外观与交互',
        label: '允许清空',
        type: 'switch',
      },
      {
        description: '是否禁用评分交互（仅只读展示）',
        field: 'props.disabled',
        group: '校验与限制',
        label: '禁用',
        type: 'switch',
      },
      {
        description: '是否在页面渲染时隐藏该评分组件',
        field: 'props.hidden',
        group: '校验与限制',
        label: '隐藏',
        type: 'switch',
      },
      {
        description: '表单校验规则配置',
        field: 'rules',
        group: '校验与限制',
        label: '校验规则',
        layout: 'vertical',
        props: {
          ruleType: 'number',
        },
        type: 'AigenRuleEditor',
      },
    ],
    event: [
      {
        description: '评分变化时',
        type: 'change',
      },
    ],
  },
  defaultSchema: {
    field: 'rate',
    input: true,
    label: '评分',
    props: {
      allowClear: true,
      allowHalf: false,
      count: 5,
      defaultValue: 3,
    },
    type: 'rate',
  },
  groupName: '表单',
  icon: 'icon--aigen--palette-outline',
  sort: 870,
} as ComponentConfigModel;
