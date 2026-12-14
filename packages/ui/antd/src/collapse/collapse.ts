import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, defineComponent, h, ref, renderSlot, watch } from 'vue';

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
    const activeKeys = ref<(number | string)[]>([]);

    watch(
      () =>
        (props.componentSchema?.children ?? [])
          .map((item) => item.id)
          .join(','),
      () => {
        const ids = (props.componentSchema?.children ?? [])
          .map((item) => item.id)
          .filter(Boolean) as string[];
        if (activeKeys.value.length === 0 && ids.length > 0) {
          activeKeys.value = [ids[0]];
        }
      },
      { immediate: true },
    );

    const collapseProps = computed(() => ({
      ...props.componentSchema?.props,
      activeKey: activeKeys.value,
      'onUpdate:activeKey': (keys: (number | string)[] | (number | string)) => {
        activeKeys.value = Array.isArray(keys) ? keys : [keys];
      },
    }));

    function findSchemaNodes(nodes: any[]): any[] {
      const result: any[] = [];
      for (const node of nodes) {
        if (!node) continue;
        if (node.props?.schema) {
          result.push(node);
        } else if (Array.isArray(node.children)) {
          result.push(...findSchemaNodes(node.children));
        }
      }
      return result;
    }

    return () => {
      const children = props.componentSchema?.children ?? [];
      return h(Collapse, collapseProps.value, {
        default: () => {
          const rawNodes = slots['edit-node']?.() ?? [];
          const schemaNodes = findSchemaNodes(rawNodes);
          if (schemaNodes.length > 0) {
            return schemaNodes.map((item: any) => {
              item.props = item.props || {};
              item.props.key = item.props.schema.id;
              item.props.header = item.props.schema.label ?? '折叠面板项';
              return item;
            });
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
