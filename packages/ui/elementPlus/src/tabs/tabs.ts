import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, defineComponent, h, ref, renderSlot, watch } from 'vue';

import { ElTabs } from 'element-plus';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

export default defineComponent({
  emits: ['update:modelValue'],
  inheritAttrs: false,
  props: {
    componentSchema: {
      default: () => ({}),
      required: true,
      type: Object as PropType<ComponentSchema>,
    },
  },
  setup(props, { attrs, emit, slots }) {
    const isNonEmpty = (v: unknown): boolean =>
      v !== undefined && v !== null && v !== '';
    const getPaneKey = (node: ComponentSchema) => {
      const p = node.props ?? {};
      if (isNonEmpty(p.key)) return p.key;
      if (isNonEmpty(p.name)) return p.name;
      return node.id ?? node.label;
    };
    const getPaneLabel = (node: ComponentSchema) => {
      const p = node.props ?? {};
      if (isNonEmpty(p.label)) return p.label;
      if (isNonEmpty(p.tab)) return p.tab;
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

    const tabsProps = computed(() => ({
      ...props.componentSchema?.props,
      ...stripInternalWrapperAttrs(attrs, [
        'modelValue',
        'onUpdate:modelValue',
      ]),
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
              item.props.name = getPaneKey(s);
              item.props.label = getPaneLabel(s);
              return item;
            });
          }
          const children = props.componentSchema?.children ?? [];
          return children.map((paneSchema: ComponentSchema) =>
            renderSlot(slots, 'node', {
              componentSchema: paneSchema,
              label: getPaneLabel(paneSchema),
              name: getPaneKey(paneSchema),
            }),
          );
        },
      });
  },
});
