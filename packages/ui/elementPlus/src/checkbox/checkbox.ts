import { defineComponent, h } from 'vue';

import { ElCheckbox, ElCheckboxButton, ElCheckboxGroup } from 'element-plus';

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
      return h(ElCheckboxGroup, props, {
        default: () => [
          radioButton
            ? options?.map((option: any) =>
                h(ElCheckboxButton, {
                  disabled: option.disabled,
                  key: option.value,
                  label: option.label,
                  value: option.value,
                }),
              )
            : options?.map((option: any) =>
                h(ElCheckbox, {
                  disabled: option.disabled,
                  key: option.value,
                  label: option.label,
                  value: option.value,
                }),
              ),
        ],
      });
    };
  },
});
