import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  component: () => import('./pagination.vue'),
  config: {
    action: [
      {
        description:
          '页码或每页条数变化时触发，回调参数为 (page: number, pageSize: number) 两个数字（非 Table 的 pagination 对象）',
        type: 'change',
      },
      {
        description:
          '每页条数变化时触发，回调参数为 (current: number, size: number)',
        type: 'showSizeChange',
      },
    ],
    attribute: [
      {
        description: '当前所在页码（支持点击 >_ 绑定页面变量）',
        field: 'props.current',
        group: '基础信息',
        label: '当前页码',
        props: {
          min: 1,
          placeholder: '1',
        },
        type: 'number',
      },
      {
        description: '每页展示的数据条数（支持点击 >_ 绑定页面变量）',
        field: 'props.pageSize',
        group: '基础信息',
        label: '每页条数',
        props: {
          min: 1,
          placeholder: '10',
        },
        type: 'number',
      },
      {
        description: '数据总条数（支持点击 >_ 绑定接口返回总数）',
        field: 'props.total',
        group: '基础信息',
        label: '数据总数',
        props: {
          min: 0,
          placeholder: '50',
        },
        type: 'number',
      },
      {
        description: '每页条数切换器的可选列表（JSON 数组）',
        field: 'props.pageSizeOptions',
        group: '基础信息',
        label: '条数选项',
        props: {
          language: 'json',
          title: '编辑每页条数选项 (JSON 数组)',
        },
        type: 'AigenCodeModal',
      },
      {
        description: '分页器在容器内的水平对齐方式',
        field: 'props.align',
        group: '外观与布局',
        label: '对齐方式',
        props: {
          options: [
            { label: '左对齐', value: 'left' },
            { label: '居中对齐', value: 'center' },
            { label: '右对齐', value: 'right' },
          ],
        },
        type: 'select',
      },
      {
        description: '分页器尺寸规格（标准 / 迷你）',
        field: 'props.size',
        group: '外观与布局',
        label: '尺寸',
        props: {
          allowClear: true,
          options: [
            { label: 'default (标准)', value: 'default' },
            { label: 'small (迷你)', value: 'small' },
          ],
        },
        type: 'select',
      },
      {
        description:
          '显示总条数提示文案模板，支持 {total}、{start}、{end} 占位符',
        field: 'props.showTotalTemplate',
        group: '外观与布局',
        label: '总数文案',
        props: {
          placeholder: '如 共 {total} 条',
        },
        type: 'input',
      },
      {
        description: '是否启用简洁分页模式',
        field: 'props.simple',
        group: '外观与布局',
        label: '简洁模式',
        type: 'switch',
      },
      {
        description: '当未指定 size 时是否根据屏幕宽度自动切换尺寸',
        field: 'props.responsive',
        group: '外观与布局',
        label: '响应式尺寸',
        type: 'switch',
      },
      {
        description: '是否展示每页条数切换下拉框',
        field: 'props.showSizeChanger',
        group: '交互与限制',
        label: '切换每页条数',
        type: 'switch',
      },
      {
        description: '是否显示快速跳转至某页输入框',
        field: 'props.showQuickJumper',
        group: '交互与限制',
        label: '快速跳转',
        type: 'switch',
      },
      {
        description: '是否显示较少的页码按钮',
        field: 'props.showLessItems',
        group: '交互与限制',
        label: '精简页码',
        type: 'switch',
      },
      {
        description: '只有一页时是否自动隐藏分页器',
        field: 'props.hideOnSinglePage',
        group: '交互与限制',
        label: '单页隐藏',
        type: 'switch',
      },
      {
        description: '是否禁用分页器交互',
        field: 'props.disabled',
        group: '校验与限制',
        label: '禁用',
        type: 'switch',
      },
      {
        description: '是否在页面渲染时隐藏该分页器',
        field: 'props.hidden',
        group: '校验与限制',
        label: '隐藏',
        type: 'switch',
      },
    ],
    event: [
      {
        description:
          '页码或每页条数变化时触发，参数为 (page: number, pageSize: number)（非 Table 的 pagination 对象）',
        type: 'change',
      },
      {
        description:
          '每页条数变化时触发，参数为 (current: number, size: number)',
        type: 'showSizeChange',
      },
    ],
  },
  defaultSchema: {
    field: 'pagination',
    input: false,
    label: '分页',
    props: {
      align: 'right',
      current: 1,
      disabled: false,
      hideOnSinglePage: false,
      pageSize: 10,
      pageSizeOptions: ['10', '20', '50', '100'],
      responsive: true,
      showLessItems: false,
      showQuickJumper: false,
      showSizeChanger: true,
      showTotalTemplate: '共 {total} 条',
      simple: false,
      size: 'default',
      total: 50,
    },
    type: 'pagination',
  },
  groupName: '导航',
  icon: 'icon--aigen--arrow-forward-ios-rounded',
  sort: 960,
} as ComponentConfigModel;
