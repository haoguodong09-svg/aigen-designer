import { createModalComponentConfig } from '@aigen-designer/hooks';

export default createModalComponentConfig({
  component: () => import('./modal.vue'),
  slots: {
    footer: {
      label: '底部操作区',
    },
    header: {
      label: '标题插槽',
    },
  },
});
