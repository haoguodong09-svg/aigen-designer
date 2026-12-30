import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType, Slots } from 'vue';

import { defineComponent, h, renderSlot } from 'vue';

import { ElCard } from 'element-plus';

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
      const { title: schemaTitle, ...restSchemaProps } =
        props.componentSchema?.props ?? {};
      const children = props.componentSchema?.children ?? [];

      const vNodeChildren =
        children.length > 0
          ? () =>
              children.map((node: ComponentSchema) =>
                renderSlot(slots, 'node', { componentSchema: node }),
              )
          : () => [renderSlot(slots, 'default')];

      const forwardedSlots = forwardNamedSlots(slots, props.componentSchema, [
        'header',
        'footer',
      ]);

      // 兼容跨适配器（Antd）title 具名插槽回退到 Element Plus header 插槽
      if (!forwardedSlots.header) {
        const titleSlotSchemas = props.componentSchema?.slots?.title;
        if (slots.title || titleSlotSchemas) {
          forwardedSlots.header = () =>
            renderSlot(slots, 'title', {}, () =>
              (titleSlotSchemas ?? []).map((subcomponentSchema) =>
                renderSlot(slots, 'node', {
                  componentSchema: subcomponentSchema,
                }),
              ),
            );
        }
      }

      return h(
        ElCard,
        {
          ...restSchemaProps,
          ...stripInternalWrapperAttrs(attrs, ['header', 'title']),
          'data-aigen-id': props.componentSchema?.id,
          header:
            restSchemaProps.header ??
            schemaTitle ??
            props.componentSchema?.label ??
            '',
        },
        {
          default: () => renderSlot(slots, 'edit-node', {}, vNodeChildren),
          ...forwardedSlots,
        },
      );
    };
  },
});
