import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { defineComponent, h, renderSlot } from 'vue';

import { useNodeAttrs } from '@aigen-designer/hooks';
import { TabPane } from 'ant-design-vue';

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
    const nodeAttrs = useNodeAttrs();

    return () => {
      const isNonEmpty = (v: unknown): boolean =>
        v !== undefined && v !== null && v !== '';
      const rawProps = props.componentSchema?.props ?? {};
      const {
        key: _key,
        label: rawLabel,
        name: _name,
        tab: rawTab,
        ...schemaProps
      } = rawProps;
      const children = props.componentSchema?.children ?? [];
      const tabTitle = isNonEmpty(rawTab)
        ? rawTab
        : isNonEmpty(rawLabel)
          ? rawLabel
          : isNonEmpty(props.componentSchema?.label)
            ? props.componentSchema?.label
            : props.componentSchema?.id;

      return h(
        TabPane,
        {
          ...schemaProps,
          ...stripInternalWrapperAttrs(attrs, ['key', 'label', 'name', 'tab']),
          ...nodeAttrs,
          'data-aigen-id': props.componentSchema?.id,
          tab: tabTitle,
        },
        {
          default: () =>
            renderSlot(slots, 'edit-node', {}, () =>
              children.map((childSchema: ComponentSchema) =>
                renderSlot(slots, 'node', { componentSchema: childSchema }),
              ),
            ),
        },
      );
    };
  },
});
