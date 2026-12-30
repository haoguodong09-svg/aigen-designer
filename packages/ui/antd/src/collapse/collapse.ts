import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, defineComponent, h, renderSlot } from 'vue';

import {
  resolveCollapseEditItems,
  useCollapseDesign,
} from '@aigen-designer/hooks';
import { Collapse } from 'ant-design-vue';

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
      ...stripInternalWrapperAttrs(attrs, ['activeKey', 'onUpdate:activeKey']),
      activeKey: activeKeys.value,
      'onUpdate:activeKey': setActiveKeys,
    }));

    const isNonEmpty = (v: unknown): boolean =>
      v !== undefined && v !== null && v !== '';
    const getPanelKey = (item: ComponentSchema) => {
      const p = item.props ?? {};
      if (isNonEmpty(p.key)) return String(p.key);
      if (isNonEmpty(p.name)) return String(p.name);
      return item.id;
    };
    const getPanelHeader = (item: ComponentSchema) => {
      const p = item.props ?? {};
      if (isNonEmpty(p.header)) return p.header;
      if (isNonEmpty(p.title)) return p.title;
      return item.label ?? '折叠面板项';
    };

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
              item.props.key = getPanelKey(schema);
              item.props.header = getPanelHeader(schema);
            },
          );
          if (editItems.length > 0) {
            return editItems;
          }

          return children.map((subSchema: ComponentSchema) =>
            renderSlot(slots, 'node', {
              componentSchema: subSchema,
              header: getPanelHeader(subSchema),
              key: getPanelKey(subSchema),
            }),
          );
        },
      });
    };
  },
});
