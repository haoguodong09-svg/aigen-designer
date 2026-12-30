import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, defineComponent, h, ref, renderSlot, watch } from 'vue';

import { Tabs } from 'ant-design-vue';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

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
    const isNonEmpty = (v: unknown): boolean =>
      v !== undefined && v !== null && v !== '';
    const getPaneKey = (node: ComponentSchema) => {
      const p = node.props ?? {};
      if (isNonEmpty(p.key)) return p.key;
      if (isNonEmpty(p.name)) return p.name;
      return node.id ?? node.label;
    };
    const getPaneTab = (node: ComponentSchema) => {
      const p = node.props ?? {};
      if (isNonEmpty(p.tab)) return p.tab;
      if (isNonEmpty(p.label)) return p.label;
      if (isNonEmpty(node.label)) return node.label;
      return node.id;
    };

    const modelValue = ref();
    watch(
      () => props.componentSchema?.props?.defaultValue,
      (newValue) => {
        const children = props.componentSchema?.children ?? [];
        const tabPaneKeys = children.map((node) => getPaneKey(node));
        if (isNonEmpty(newValue) && tabPaneKeys.includes(newValue)) {
          modelValue.value = newValue;
        } else if (isNonEmpty(newValue)) {
          const matched = children.find(
            (node) =>
              node.id === newValue ||
              node.props?.key === newValue ||
              node.props?.name === newValue ||
              node.label === newValue ||
              node.props?.label === newValue ||
              node.props?.tab === newValue,
          );
          modelValue.value = matched ? getPaneKey(matched) : tabPaneKeys[0];
        } else {
          modelValue.value = tabPaneKeys[0];
        }
      },
      {
        immediate: true,
      },
    );

    const componentSchema = computed(() => ({
      ...props.componentSchema?.props,
      ...stripInternalWrapperAttrs(attrs, ['activeKey', 'onUpdate:activeKey']),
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
              item.props.key = getPaneKey(s);
              item.props.tab = getPaneTab(s);
              return item;
            });
          }

          // 直接渲染（动态读取保持响应式）
          const children = props.componentSchema?.children ?? [];
          return children.map((paneSchema: ComponentSchema) =>
            renderSlot(slots, 'node', {
              componentSchema: paneSchema,
              key: getPaneKey(paneSchema),
              tab: getPaneTab(paneSchema),
            }),
          );
        },
      });
  },
});
