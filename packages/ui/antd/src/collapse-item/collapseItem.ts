import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { defineComponent, h, renderSlot } from 'vue';

import { useCollapseItemDesign, useNodeAttrs } from '@aigen-designer/hooks';
import { CollapsePanel } from 'ant-design-vue';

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
    const getPanelKey = (item?: ComponentSchema) => {
      const p = item?.props ?? {};
      if (isNonEmpty(p.key)) return String(p.key);
      if (isNonEmpty(p.name)) return String(p.name);
      return item?.id;
    };
    const nodeAttrs = useNodeAttrs();
    const { onDragenter, onDragover } = useCollapseItemDesign(() =>
      getPanelKey(props.componentSchema),
    );

    return () => {
      const {
        header: rawHeader,
        key: _key,
        name: _name,
        title: rawTitle,
        ...schemaProps
      } = props.componentSchema?.props ?? {};
      const children = props.componentSchema?.children ?? [];
      const header = isNonEmpty(rawHeader)
        ? rawHeader
        : isNonEmpty(rawTitle)
          ? rawTitle
          : (props.componentSchema?.label ?? '折叠面板项');
      const panelKey = getPanelKey(props.componentSchema);

      return h(
        CollapsePanel,
        {
          ...schemaProps,
          ...stripInternalWrapperAttrs(attrs, [
            'header',
            'key',
            'name',
            'title',
          ]),
          ...nodeAttrs,
          'data-aigen-id': props.componentSchema?.id,
          header,
          key: panelKey,
          onDragenter,
          onDragover,
        },
        {
          default: () =>
            renderSlot(slots, 'edit-node', {}, () =>
              children.map((subSchema: ComponentSchema) =>
                renderSlot(slots, 'node', { componentSchema: subSchema }),
              ),
            ),
        },
      );
    };
  },
});
