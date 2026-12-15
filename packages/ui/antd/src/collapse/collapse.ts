import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, defineComponent, h, renderSlot } from 'vue';

import {
  resolveCollapseEditItems,
  useCollapseDesign,
} from '@aigen-designer/hooks';
import { Collapse } from 'ant-design-vue';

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
      activeKey: activeKeys.value,
      'onUpdate:activeKey': setActiveKeys,
    }));

    return () => {
      const children = (props.componentSchema?.children ?? []).filter(
        (item) => item?.type === 'collapse-item',
      );
      return h(Collapse, collapseProps.value, {
        default: () => {
          const rawNodes = slots['edit-node']?.() ?? [];
          const editItems = resolveCollapseEditItems(
            rawNodes,
            (item, schema) => {
              item.props.key = schema.id;
              item.props.header = schema.label ?? '折叠面板项';
            },
          );
          if (editItems.length > 0) {
            return editItems;
          }

          return children.map((subSchema: ComponentSchema) =>
            renderSlot(slots, 'node', {
              componentSchema: subSchema,
              header: subSchema.label ?? '折叠面板项',
              key: subSchema.id,
            }),
          );
        },
      });
    };
  },
});
