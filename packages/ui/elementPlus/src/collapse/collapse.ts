import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, defineComponent, h, renderSlot } from 'vue';

import {
  resolveCollapseEditItems,
  useCollapseDesign,
} from '@aigen-designer/hooks';
import { ElCollapse } from 'element-plus';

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
    const { activeKeys, setActiveKeys } = useCollapseDesign(
      () => props.componentSchema,
    );

    const collapseProps = computed(() => ({
      ...props.componentSchema?.props,
      ...stripInternalWrapperAttrs(attrs, [
        'modelValue',
        'onUpdate:modelValue',
      ]),
      modelValue: props.componentSchema?.props?.accordion
        ? activeKeys.value[0]
        : activeKeys.value,
      'onUpdate:modelValue': setActiveKeys,
    }));

    const isNonEmpty = (v: unknown): boolean =>
      v !== undefined && v !== null && v !== '';
    const getPanelKey = (item: ComponentSchema) => {
      const p = item.props ?? {};
      if (isNonEmpty(p.key)) return String(p.key);
      if (isNonEmpty(p.name)) return String(p.name);
      return item.id;
    };
    const getPanelTitle = (item: ComponentSchema) => {
      const p = item.props ?? {};
      if (isNonEmpty(p.title)) return p.title;
      if (isNonEmpty(p.header)) return p.header;
      return item.label ?? '折叠面板项';
    };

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
              item.props.name = getPanelKey(schema);
              item.props.title = getPanelTitle(schema);
            },
          );
          if (editItems.length > 0) {
            return editItems;
          }

          return children.map((subcomponentSchema: ComponentSchema) =>
            renderSlot(slots, 'node', {
              componentSchema: subcomponentSchema,
              name: getPanelKey(subcomponentSchema),
              title: getPanelTitle(subcomponentSchema),
            }),
          );
        },
      });
    };
  },
});
