import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { defineComponent, h, renderSlot } from 'vue';

import { useCollapseItemDesign, useNodeAttrs } from '@aigen-designer/hooks';
import { CollapsePanel } from 'ant-design-vue';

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
        CollapsePanel,
        {
          ...schemaProps,
          ...nodeAttrs,
          'data-aigen-id': props.componentSchema?.id,
          header: props.componentSchema?.label ?? '折叠面板项',
          key: props.componentSchema?.id,
          onDragenter,
          onDragover,
        },
        {
          default: () =>
            renderSlot(slots, 'edit-node', {}, () =>
              children.map((subSchema: ComponentSchema) =>
                renderSlot(slots, 'node', { componentSchema: subSchema }),
              ),
            ),
        },
      );
    };
  },
});
