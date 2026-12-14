import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  component: () => import('./descriptions.vue'),
  config: {
    attribute: [
      {
        description: '描述列表顶部的标题文案',
        field: 'props.title',
        group: '基础信息',
        label: '列表标题',
        type: 'input',
      },
      {
        description:
          '描述列表项数组（[{ label, value, span }]），支持 >_ 绑定页面状态变量',
        field: 'props.items',
        group: '基础信息',
        label: '列表项数据',
        props: {
          language: 'json',
          title: '编辑描述列表项 (JSON 数组)',
        },
        type: 'AigenCodeModal',
      },
      {
        description: '一行中展示的描述项列数',
        field: 'props.column',
        group: '外观与布局',
        label: '列数',
        props: {
          max: 6,
          min: 1,
        },
        type: 'number',
      },
      {
        description: '是否展示外边框与单元格分割线',
        field: 'props.bordered',
        group: '外观与布局',
        label: '显示边框',
        type: 'switch',
      },
      {
        description: '设置描述项标签与内容的排列方向',
        field: 'props.layout',
        group: '外观与布局',
        label: '布局方向',
        props: {
          options: [
            { label: '水平 (horizontal)', value: 'horizontal' },
            { label: '垂直 (vertical)', value: 'vertical' },
          ],
        },
        type: 'select',
      },
      {
        description: '设置描述列表的尺寸规格',
        field: 'props.size',
        group: '外观与布局',
        label: '尺寸',
        props: {
          allowClear: true,
          options: [
            { label: 'default', value: 'default' },
            { label: 'middle', value: 'middle' },
            { label: 'small', value: 'small' },
          ],
        },
        type: 'select',
      },
      {
        description: '是否在页面渲染时隐藏该描述列表',
        field: 'props.hidden',
        group: '校验与限制',
        label: '隐藏',
        type: 'switch',
      },
    ],
  },
  defaultSchema: {
    label: '描述列表',
    props: {
      bordered: true,
      column: 3,
      layout: 'horizontal',
      size: 'middle',
      title: '基础详情',
      items: [
        { label: '姓名', value: '张三' },
        { label: '联系电话', value: '13800138000' },
        { label: '所在部门', value: '研发中心' },
        { label: '入职日期', value: '2024-03-15' },
        { label: '办公地址', span: 2, value: '北京市朝阳区建国路 88 号' },
      ],
    },
    type: 'descriptions',
  },
  groupName: '数据展示',
  icon: 'icon--aigen--wysiwyg-rounded',
  sort: 970,
} as ComponentConfigModel;
