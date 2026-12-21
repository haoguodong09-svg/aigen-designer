import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, defineComponent, h, ref, renderSlot, watch } from 'vue';

import { Tabs } from 'ant-design-vue';

export default defineComponent({
  props: {
    componentSchema: {
      default: () => ({}),
      required: true,
      type: Object as PropType<ComponentSchema>,
    },
  },
  setup(props, { slots }) {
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

    const componentSchema = computed(() => ({
      ...props.componentSchema?.props,
      activeKey: modelValue.value,
      'onUpdate:activeKey': (e: any) => {
        modelValue.value = e;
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
      h(Tabs, componentSchema.value, {
        default: () => {
          const rawNodes = slots['edit-node']?.() ?? [];
          const schemaNodes = findSchemaNodes(rawNodes);
          // 设计区渲染
          if (schemaNodes.length) {
            return schemaNodes.map((item: any) => {
              item.props = item.props || {};
              const s = item.props.schema;
              item.props.key = s.id ?? s.label;
              item.props.tab = s.props?.tab ?? s.label ?? s.id;
              return item;
            });
          }

          // 直接渲染（动态读取保持响应式）
          const children = props.componentSchema?.children ?? [];
          return children.map((paneSchema: ComponentSchema) =>
            renderSlot(slots, 'node', {
              componentSchema: paneSchema,
              key: paneSchema.id ?? paneSchema.label,
              tab: paneSchema.props?.tab ?? paneSchema.label ?? paneSchema.id,
            }),
          );
        },
      });
  },
});
