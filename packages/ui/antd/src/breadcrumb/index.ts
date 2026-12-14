import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  component: () => import('./breadcrumb.vue'),
  config: {
    attribute: [
      {
        description:
          '面包屑节点数组（[{ title, href }]），支持 >_ 绑定页面状态变量',
        field: 'props.items',
        group: '基础信息',
        label: '导航项',
        props: {
          language: 'json',
          title: '编辑面包屑导航项 (JSON 数组)',
        },
        type: 'AigenCodeModal',
      },
      {
        description: '各级导航之间的分隔符字符，默认为 /',
        field: 'props.separator',
        group: '外观与布局',
        label: '分隔符',
        props: {
          placeholder: '/',
        },
        type: 'input',
      },
      {
        description: '是否在页面渲染时隐藏该面包屑导航',
        field: 'props.hidden',
        group: '校验与限制',
        label: '隐藏',
        type: 'switch',
      },
    ],
  },
  defaultSchema: {
    label: '面包屑',
    props: {
      separator: '/',
      items: [
        { href: '#/', title: '首页' },
        { title: '系统管理' },
        { title: '用户列表' },
      ],
    },
    type: 'breadcrumb',
  },
  groupName: '导航',
  icon: 'icon--aigen--arrow-forward-ios-rounded',
  sort: 965,
} as ComponentConfigModel;
