import { defineComponent, h } from 'vue';

import { ElRadio, ElRadioButton, ElRadioGroup } from 'element-plus';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

// 二次封装组件
export default defineComponent({
  emits: ['update:modelValue'],
  inheritAttrs: false,
  setup(_, { attrs, emit }) {
    function handleUpdate(e = null): void {
      emit('update:modelValue', e);
    }

    return () => {
      const { options, radioButton, ...restAttrs } = stripInternalWrapperAttrs(
        attrs,
        ['onUpdate:modelValue'],
      );
      const props: Record<string, any> = {
        ...restAttrs,
        'onUpdate:modelValue': handleUpdate,
      };
      return h(ElRadioGroup, props, {
        default: () => [
          radioButton
            ? options?.map((option: any) =>
                h(
                  ElRadioButton,
                  {
                    disabled: option.disabled,
                    key: option.value,
                    value: option.value,
                  },
                  { default: () => option.label },
                ),
              )
            : options?.map((option: any) =>
                h(
                  ElRadio,
                  {
                    disabled: option.disabled,
                    key: option.value,
                    value: option.value,
                  },
                  { default: () => option.label },
                ),
              ),
        ],
      });
    };
  },
});
