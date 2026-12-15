import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, defineComponent, h, renderSlot } from 'vue';

import {
  resolveCollapseEditItems,
  useCollapseDesign,
} from '@aigen-designer/hooks';
import { ElCollapse } from 'element-plus';

export default defineComponent({
  props: {
    componentSchema: {
      default: () => ({}),
      required: true,
      type: Object as PropType<ComponentSchema>,
    },
  },
  setup(props, { slots }) {
    const { activeKeys, setActiveKeys } = useCollapseDesign(
      () => props.componentSchema,
    );

    const collapseProps = computed(() => ({
      ...props.componentSchema?.props,
      modelValue: props.componentSchema?.props?.accordion
        ? activeKeys.value[0]
        : activeKeys.value,
      'onUpdate:modelValue': setActiveKeys,
    }));

    return () => {
      const children = (props.componentSchema?.children ?? []).filter(
        (item) => item?.type === 'collapse-item',
      );

      return h(ElCollapse, collapseProps.value, {
        default: () => {
          const rawNodes = slots['edit-node']?.() ?? [];
          const editItems = resolveCollapseEditItems(
            rawNodes,
            (item, schema) => {
              item.props.name = schema.id;
              item.props.title = schema.label ?? '折叠面板项';
            },
          );
          if (editItems.length > 0) {
            return editItems;
          }

          return children.map((subcomponentSchema: ComponentSchema) =>
            renderSlot(slots, 'node', {
              componentSchema: subcomponentSchema,
              name: subcomponentSchema.id,
              title: subcomponentSchema.label ?? '折叠面板项',
            }),
          );
        },
      });
    };
  },
});
