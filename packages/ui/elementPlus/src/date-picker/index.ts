import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  component: () => import('./date-picker.vue'),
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
        props: {
          placeholder: '请选择默认日期',
          type: 'date',
          valueFormat: 'YYYY-MM-DD',
        },
        show: ({ values }) =>
          !values.props?.type || values.props.type === 'date',
        type: 'date',
      },
      {
        field: 'props.defaultValue',
        label: '默认值',
        props: {
          format: 'YYYY-MM-DD HH:mm:ss',
          placeholder: '请选择默认时间',
          type: 'datetime',
          valueFormat: 'YYYY-MM-DD HH:mm:ss',
        },
        show: ({ values }) => values.props?.type === 'datetime',
        type: 'date',
      },
      {
        field: 'props.defaultValue',
        label: '默认值',
        props: {
          format: 'YYYY-MM',
          placeholder: '请选择默认月份',
          type: 'month',
          valueFormat: 'YYYY-MM',
        },
        show: ({ values }) => values.props?.type === 'month',
        type: 'date',
      },
      {
        field: 'props.defaultValue',
        label: '默认值',
        props: {
          format: 'YYYY',
          placeholder: '请选择默认年份',
          type: 'year',
          valueFormat: 'YYYY',
        },
        show: ({ values }) => values.props?.type === 'year',
        type: 'date',
      },
      {
        field: 'props.defaultValue',
        label: '默认值',
        props: {
          format: 'ww [周]',
          placeholder: '请选择默认周',
          type: 'week',
          valueFormat: 'YYYY-MM-DD',
        },
        show: ({ values }) => values.props?.type === 'week',
        type: 'date',
      },
      {
        field: 'props.defaultValue',
        label: '默认值',
        props: {
          endPlaceholder: '结束',
          startPlaceholder: '开始',
          type: 'daterange',
          valueFormat: 'YYYY-MM-DD',
        },
        show: ({ values }) => values.props?.type === 'daterange',
        type: 'date',
      },
      {
        field: 'props.defaultValue',
        label: '默认值',
        props: {
          endPlaceholder: '结束',
          format: 'YYYY-MM-DD HH:mm:ss',
          startPlaceholder: '开始',
          type: 'datetimerange',
          valueFormat: 'YYYY-MM-DD HH:mm:ss',
        },
        show: ({ values }) => values.props?.type === 'datetimerange',
        type: 'date',
      },
      {
        field: 'props.defaultValue',
        label: '默认值',
        props: {
          endPlaceholder: '结束',
          format: 'YYYY-MM',
          startPlaceholder: '开始',
          type: 'monthrange',
          valueFormat: 'YYYY-MM',
        },
        show: ({ values }) => values.props?.type === 'monthrange',
        type: 'date',
      },
      {
        field: 'props.defaultValue',
        label: '默认值',
        props: {
          placeholder: '请选择默认日期',
          type: 'dates',
          valueFormat: 'YYYY-MM-DD',
        },
        show: ({ values }) => values.props?.type === 'dates',
        type: 'date',
      },
      {
        field: 'props.type',
        label: '日期类型',
        onChange({ value, values }: { value: any; values: any }) {
          values.props.defaultValue = null;
          if (['date', 'daterange', 'dates'].includes(value)) {
            values.props.format = 'YYYY-MM-DD';
            values.props.valueFormat = 'YYYY-MM-DD';
          } else if (['week'].includes(value)) {
            values.props.format = 'ww [周]';
            values.props.valueFormat = 'YYYY-MM-DD';
          } else if (['month', 'monthrange'].includes(value)) {
            values.props.format = 'YYYY-MM';
            values.props.valueFormat = 'YYYY-MM';
          } else if (['datetime', 'datetimerange'].includes(value)) {
            values.props.format = 'YYYY-MM-DD HH:mm:ss';
            values.props.valueFormat = 'YYYY-MM-DD HH:mm:ss';
          } else if (['year'].includes(value)) {
            values.props.format = 'YYYY';
            values.props.valueFormat = 'YYYY';
          }
        },
        props: {
          options: [
            {
              label: '日期',
              value: 'date',
            },
            {
              label: '周',
              value: 'week',
            },
            {
              label: '月份',
              value: 'month',
            },
            {
              label: '年份',
              value: 'year',
            },
            {
              label: '时间',
              value: 'datetime',
            },
            {
              label: '时间范围',
              value: 'datetimerange',
            },
            {
              label: '日期范围',
              value: 'daterange',
            },
            {
              label: '月份范围',
              value: 'monthrange',
            },
            {
              label: '多个日期',
              value: 'dates',
            },
          ],
        },
        type: 'select',
      },
      {
        field: 'props.startPlaceholder',
        label: '开始占位符',
        show({ values }) {
          return ['daterange', 'datetimerange', 'monthrange'].includes(
            values.props.type,
          );
        },
        type: 'input',
      },
      {
        field: 'props.endPlaceholder',
        label: '结束占位符',
        show({ values }) {
          return ['daterange', 'datetimerange', 'monthrange'].includes(
            values.props.type,
          );
        },
        type: 'input',
      },
      {
        field: 'props.placeholder',
        label: '占位内容',
        show({ values }) {
          return !['daterange', 'datetimerange', 'monthrange'].includes(
            values.props.type,
          );
        },
        type: 'input',
      },
      {
        defaultValue: 'default',
        field: 'props.size',
        label: '尺寸',
        props: {
          clearable: true,
          options: [
            {
              label: '大号',
              value: 'large',
            },
            {
              label: '中等',
              value: 'default',
            },
            {
              label: '小型',
              value: 'small',
            },
          ],
        },
        type: 'select',
      },
      {
        field: 'props.editable',
        label: '可输入',
        type: 'switch',
      },
      {
        field: 'props.format',
        label: '显示格式',
        type: 'input',
      },
      {
        field: 'props.valueFormat',
        label: '数据格式',
        type: 'input',
      },
      {
        field: 'props.rangeSeparator',
        label: '分割符',
        show({ values }) {
          return ['daterange', 'datetimerange', 'monthrange'].includes(
            values.props.type,
          );
        },
        type: 'input',
      },
      {
        field: 'props.clearable',
        label: '可清空',
        type: 'switch',
      },
      {
        field: 'props.readonly',
        label: '只读',
        type: 'switch',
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
    field: 'date',
    input: true,
    label: '日期选择器',
    props: {
      endPlaceholder: '请选择',
      format: 'YYYY-MM-DD',
      placeholder: '请选择',
      startPlaceholder: '请选择',
      type: 'date',
      valueFormat: 'YYYY-MM-DD',
    },
    type: 'date',
  },
  groupName: '表单',
  icon: 'icon--aigen--calendar-month-outline-rounded',
  sort: 910,
} as ComponentConfigModel;
