import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  component: () => import('./space'),
  config: {
    attribute: [
      {
        description: '设置内部子元素的排列方向（水平 / 垂直）',
        field: 'props.direction',
        group: '外观与布局',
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
        description: '设置子元素间距（small / middle / large 或像素数字）',
        field: 'props.size',
        group: '外观与布局',
        label: '间距大小',
        props: {
          allowClear: true,
          options: [
            { label: 'small (8px)', value: 'small' },
            { label: 'middle (16px)', value: 'middle' },
            { label: 'large (24px)', value: 'large' },
          ],
        },
        type: 'select',
      },
      {
        description: '设置子元素在交叉轴上的对齐方式',
        field: 'props.align',
        group: '外观与布局',
        label: '对齐方式',
        props: {
          allowClear: true,
          options: [
            { label: 'start', value: 'start' },
            { label: 'end', value: 'end' },
            { label: 'center', value: 'center' },
            { label: 'baseline', value: 'baseline' },
          ],
        },
        type: 'select',
      },
      {
        description: '子元素超出容器宽度时是否自动换行（仅水平方向生效）',
        field: 'props.wrap',
        group: '外观与布局',
        label: '自动换行',
        type: 'switch',
      },
      {
        description: '是否在页面渲染时隐藏该间距容器',
        field: 'props.hidden',
        group: '校验与限制',
        label: '隐藏',
        type: 'switch',
      },
    ],
  },
  defaultSchema: {
    label: '间距容器',
    props: {
      align: 'center',
      direction: 'horizontal',
      size: 'middle',
      wrap: true,
    },
    type: 'space',
    children: [],
  },
  groupName: '布局',
  icon: 'icon--aigen--auto-awesome-mosaic-outline',
  sort: 730,
} as ComponentConfigModel;
