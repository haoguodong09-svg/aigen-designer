import { defineComponent, h } from 'vue';

import { ElRadio, ElRadioButton, ElRadioGroup } from 'element-plus';

import 'element-plus/es/components/select/style/css';

// 二次封装组件
export default defineComponent({
  emits: ['update:modelValue'],
  setup(_, { attrs, emit }) {
    function handleUpdate(e = null): void {
      emit('update:modelValue', e);
    }

    return () => {
      const { options, radioButton, ...restAttrs } = attrs as Record<
        string,
        any
      >;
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
