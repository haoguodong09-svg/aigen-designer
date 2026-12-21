import type { ComponentConfigModel } from '@aigen-designer/types';

export default {
  component: () => import('./tabPane.vue'),
  config: {
    attribute: [
      {
        field: 'props.label',
        label: '标签标题',
        type: 'input',
      },
    ],
  },
  defaultSchema: {
    label: '标签内容',
    props: {
      label: '标签',
    },
    type: 'tab-pane',
    children: [],
  },
  editConstraints: {
    locked: true,
    preserveDropBox: true,
    parentWhitelist: ['tabs'],
  },
} as ComponentConfigModel;
