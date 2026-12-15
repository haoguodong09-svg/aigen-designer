import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { defineComponent, h, renderSlot } from 'vue';

import { useCollapseItemDesign, useNodeAttrs } from '@aigen-designer/hooks';
import { ElCollapseItem } from 'element-plus';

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
    const { onDragenter, onDragover } = useCollapseItemDesign(
      () => props.componentSchema?.id,
    );

    return () => {
      const schemaProps = {
        ...props.componentSchema?.props,
      };
      const children = props.componentSchema?.children ?? [];

      return h(
        ElCollapseItem,
        {
          ...schemaProps,
          ...nodeAttrs,
          'data-aigen-id': props.componentSchema?.id,
          name: props.componentSchema?.id,
          onDragenter,
          onDragover,
          title: props.componentSchema?.label ?? '折叠面板项',
        },
        {
          default: () =>
            renderSlot(slots, 'edit-node', {}, () =>
              children.map((subcomponentSchema: ComponentSchema) =>
                renderSlot(slots, 'node', {
                  componentSchema: subcomponentSchema,
                }),
              ),
            ),
        },
      );
    };
  },
});
