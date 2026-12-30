import { defineComponent, h, ref, useAttrs } from 'vue';

import { Switch } from 'ant-design-vue';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

/**
 * Ant Design Vue Switch 轻量适配层：
 * - 阻止历史/AI 生成 Schema 中的 `value` / `defaultChecked` 透传到原生 Switch，
 *   避免触发 `Warning: [ant-design-vue: Switch] 'value' is not validate prop, do you mean 'checked'?`
 * - 当未显式传入 `checked` 时，将 `value` / `defaultChecked` 映射为 `checked`
 */
export default defineComponent({
  inheritAttrs: false,
  name: 'AigenSwitch',
  props: {
    checked: {
      default: undefined,
      type: [Boolean, Number, String],
    },
  },
  setup(props, { expose, slots }) {
    const attrs = useAttrs();
    const switchRef = ref<null | { blur?: () => void; focus?: () => void }>(
      null,
    );

    expose({
      blur: () => switchRef.value?.blur?.(),
      focus: () => switchRef.value?.focus?.(),
    });

    return () => {
      const {
        defaultChecked,
        'onUpdate:value': _ignoredOnUpdateValue,
        value,
        ...restAttrs
      } = stripInternalWrapperAttrs(attrs);

      const resolvedChecked =
        props.checked === undefined
          ? value === undefined
            ? defaultChecked
            : value
          : props.checked;

      const compProps: Record<string, unknown> = {
        ...restAttrs,
        ref: switchRef,
        ...(resolvedChecked === undefined ? {} : { checked: resolvedChecked }),
      };

      return h(Switch, compProps, slots);
    };
  },
});
