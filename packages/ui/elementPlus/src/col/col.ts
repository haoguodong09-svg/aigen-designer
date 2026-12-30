import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { defineComponent, h, renderSlot } from 'vue';

import { ElCol } from 'element-plus';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

export default defineComponent({
  inheritAttrs: false,
  props: {
    componentSchema: {
      default: () => ({}),
      required: true,
      type: Object as PropType<ComponentSchema>,
    },
  },
  setup(props, { attrs, slots }) {
    return () => {
      const schemaProps = props.componentSchema?.props ?? {};
      const children = props.componentSchema?.children ?? [];

      return h(
        ElCol,
        {
          ...schemaProps,
          ...stripInternalWrapperAttrs(attrs),
          'data-aigen-id': props.componentSchema?.id,
        },
        {
          default: () =>
            renderSlot(slots, 'edit-node', {}, () =>
              children.map((node: ComponentSchema) =>
                renderSlot(slots, 'node', { componentSchema: node }),
              ),
            ),
        },
      );
    };
  },
});
