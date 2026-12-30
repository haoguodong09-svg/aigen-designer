import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, defineComponent, h, renderSlot } from 'vue';

import { normalizeStyleObject } from '@aigen-designer/utils';
import { Space } from 'ant-design-vue';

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
    const spaceProps = computed(() => {
      const raw = props.componentSchema?.props ?? {};
      const sizeVal = raw.size;
      const numericSize = Number(sizeVal);
      const normalizedSize =
        typeof sizeVal === 'string' && /^\d+$/.test(sizeVal.trim())
          ? numericSize
          : sizeVal;
      return {
        ...raw,
        ...(normalizedSize === undefined ? {} : { size: normalizedSize }),
      };
    });

    return () => {
      const children = props.componentSchema?.children ?? [];
      const cleanAttrs = stripInternalWrapperAttrs(attrs, ['size', 'style']);
      return h(
        Space,
        {
          ...spaceProps.value,
          ...cleanAttrs,
          style: {
            minHeight: '32px',
            width:
              spaceProps.value.direction === 'vertical' ? '100%' : undefined,
            ...normalizeStyleObject(spaceProps.value.style),
            ...normalizeStyleObject(attrs.style),
          },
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
