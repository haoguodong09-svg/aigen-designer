import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType, Slots } from 'vue';

import { defineComponent, h, renderSlot } from 'vue';

import { Card } from 'ant-design-vue';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

function forwardNamedSlots(
  slots: Slots,
  componentSchema: ComponentSchema | undefined,
  slotNames: string[],
) {
  const forwarded: Record<string, () => ReturnType<typeof renderSlot>> = {};
  for (const slotName of slotNames) {
    const slotSchemas = componentSchema?.slots?.[slotName];
    if (slots[slotName] || slotSchemas) {
      forwarded[slotName] = () =>
        renderSlot(slots, slotName, {}, () =>
          (slotSchemas ?? []).map((subcomponentSchema) =>
            renderSlot(slots, 'node', {
              componentSchema: subcomponentSchema,
            }),
          ),
        );
    }
  }
  return forwarded;
}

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
        Card,
        {
          ...schemaProps,
          ...stripInternalWrapperAttrs(attrs, ['title']),
          'data-aigen-id': props.componentSchema?.id,
          title: schemaProps.title ?? props.componentSchema?.label ?? '',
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
          ...forwardNamedSlots(slots, props.componentSchema, [
            'title',
            'extra',
          ]),
        },
      );
    };
  },
});
