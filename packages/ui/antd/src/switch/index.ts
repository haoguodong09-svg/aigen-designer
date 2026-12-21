import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  bindModel: 'checked',
  component: async () => (await import('ant-design-vue')).Switch,
  config: {
    attribute: [
      {
        field: 'field',
        label: '数据字段',
        type: 'AigenField',
      },
      {
        field: 'label',
        label: '标题',
        type: 'input',
      },
      {
        field: 'props.defaultValue',
        label: '默认值',
        type: 'switch',
      },
      {
        field: 'props.checkedValue',
        label: 'ON状态值',
        onChange(e: any) {
          setTimeout(() => setDefaultValue(e));
        },
        type: 'input',
      },
      {
        field: 'props.unCheckedValue',
        label: 'OFF状态值',
        onChange(e: any) {
          setTimeout(() => setDefaultValue(e));
        },
        type: 'input',
      },
      {
        field: 'props.checkedChildren',
        label: 'ON状态描述',
        type: 'input',
      },
      {
        field: 'props.unCheckedChildren',
        label: 'OFF状态描述',
        type: 'input',
      },
      {
        field: 'props.size',
        label: '尺寸',
        props: {
          allowClear: true,
          options: [
            {
              label: 'default',
              value: 'default',
            },
            {
              label: 'small',
              value: 'small',
            },
          ],
        },
        type: 'select',
      },
      {
        field: 'props.disabled',
        label: '禁用',
        type: 'switch',
      },
      {
        field: 'props.hidden',
        label: '隐藏',
        type: 'switch',
      },
      {
        description: '校验规则需要配合表单使用',
        field: 'rules',
        label: '表单校验',
        layout: 'vertical',
        props: {
          ruleType: 'boolean',
        },
        type: 'AigenRuleEditor',
      },
    ],
    event: [
      {
        description: '值变化时',
        type: 'change',
      },
    ],
  },
  defaultSchema: {
    field: 'switch',
    input: true,
    label: '开关',
    props: {
      defaultValue: false,
    },
    type: 'switch',
  },
  groupName: '表单',
  icon: 'icon--aigen--toggle-off-outline',
  sort: 930,
} as ComponentConfigModel;

function setDefaultValue(e: any) {
  e.values.props ??= {};
  const defaultValue = e.values.props.unCheckedValue ?? false;
  if (e.values.props.unCheckedValue === '') {
    delete e.values.props.unCheckedValue;
  }
  if (e.values.props.checkedValue === '') {
    delete e.values.props.checkedValue;
  }
  e.values.props.defaultValue = defaultValue;
}
