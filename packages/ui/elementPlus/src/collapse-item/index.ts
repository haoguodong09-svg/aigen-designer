import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  component: () => import('./collapseItem'),
  config: {
    attribute: [
      {
        field: 'label',
        label: '面板标题',
        type: 'input',
      },
      {
        field: 'props.disabled',
        label: '禁用',
        type: 'switch',
      },
    ],
  },
  defaultSchema: {
    label: '面板项',
    type: 'collapse-item',
    children: [],
  },
  editConstraints: {
    immovable: true,
    preserveDropBox: true,
    parentWhitelist: ['collapse'],
  },
} as ComponentConfigModel;
