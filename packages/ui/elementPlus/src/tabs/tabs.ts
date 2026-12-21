import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, defineComponent, h, ref, renderSlot, watch } from 'vue';

import { ElTabs } from 'element-plus';

export default defineComponent({
  emits: ['update:modelValue'],
  props: {
    componentSchema: {
      default: () => ({}),
      required: true,
      type: Object as PropType<ComponentSchema>,
    },
  },
  setup(props, { attrs, emit, slots }) {
    const modelValue = ref();
    watch(
      () => props.componentSchema?.props?.defaultValue,
      (newValue) => {
        const tabPaneKeys = props.componentSchema?.children?.map(
          (node) => node.id ?? node.label,
        );
        const tabPaneLabels = props.componentSchema?.children?.map(
          (node) => node.label,
        );
        if (newValue && tabPaneKeys?.includes(newValue)) {
          modelValue.value = newValue;
        } else if (newValue && tabPaneLabels?.includes(newValue)) {
          const matched = props.componentSchema?.children?.find(
            (node) => node.label === newValue,
          );
          modelValue.value = matched?.id ?? matched?.label;
        } else {
          modelValue.value = tabPaneKeys?.[0];
        }
      },
      {
        immediate: true,
      },
    );

    const tabsProps = computed(() => ({
      ...attrs,
      ...props.componentSchema?.props,
      modelValue: modelValue.value,
      'onUpdate:modelValue': (e: any) => {
        modelValue.value = e;
        emit('update:modelValue', e);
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

    return () =>
      h(ElTabs, tabsProps.value, {
        default: () => {
          const rawNodes = slots['edit-node']?.() ?? [];
          const schemaNodes = findSchemaNodes(rawNodes);
          // 设计区渲染
          if (schemaNodes.length) {
            return schemaNodes.map((item: any) => {
              item.props = item.props || {};
              const s = item.props.schema;
              item.props.name = s.id ?? s.label;
              item.props.label = s.props?.label ?? s.label ?? s.id;
              return item;
            });
          }
          const children = props.componentSchema?.children ?? [];
          return children.map((paneSchema: ComponentSchema) =>
            renderSlot(slots, 'node', {
              componentSchema: paneSchema,
              name: paneSchema.id ?? paneSchema.label,
            }),
          );
        },
      });
  },
});
