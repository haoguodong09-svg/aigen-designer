import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { defineComponent, h, renderSlot } from 'vue';

import { useNodeAttrs } from '@aigen-designer/hooks';
import { TabPane } from 'ant-design-vue';

export default defineComponent({
  props: {
    componentSchema: {
      default: () => ({}),
      required: true,
      type: Object as PropType<ComponentSchema>,
    },
  },
  setup(props, { slots }) {
    const nodeAttrs = useNodeAttrs();

    return () => {
      const schemaProps = props.componentSchema?.props ?? {};
      const children = props.componentSchema?.children ?? [];

      return h(
        TabPane,
        {
          ...schemaProps,
          ...nodeAttrs,
          'data-aigen-id': props.componentSchema?.id,
          tab:
            schemaProps.tab ??
            props.componentSchema?.label ??
            props.componentSchema?.id,
        },
        {
          default: () =>
            renderSlot(slots, 'edit-node', {}, () =>
              children.map((childSchema: ComponentSchema) =>
                renderSlot(slots, 'node', { componentSchema: childSchema }),
              ),
            ),
        },
      );
    };
  },
});
