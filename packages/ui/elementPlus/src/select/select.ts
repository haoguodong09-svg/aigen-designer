import { defineComponent, h, ref } from 'vue';

import { ElOption, ElSelect } from 'element-plus';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

// 二次封装组件
export default defineComponent({
  // 同时支持两种 v-model 协议：value 与 modelValue
  emits: ['update:modelValue', 'update:value'],
  inheritAttrs: false,
  setup(_, { attrs, emit, expose }) {
    const selectRef = ref();
    const dynamicOptions = ref<any[] | null>(null);

    function handleUpdate(e = null): void {
      emit('update:modelValue', e);
      emit('update:value', e);
    }

    expose({
      blur: () => selectRef.value?.blur?.(),
      clear: () => selectRef.value?.clear?.(),
      focus: () => selectRef.value?.focus?.(),
      getNativeRef: () => selectRef.value,
      setOptions: (opts: any[]) => {
        dynamicOptions.value = opts;
      },
    });

    return () => {
      const options = dynamicOptions.value ?? (attrs.options as any[]) ?? [];
      const {
        model: _ignoredModel,
        'onUpdate:value': _ignoredUpdateValue,
        value: _ignoredValue,
        ...restAttrs
      } = stripInternalWrapperAttrs(attrs);
      const props: Record<string, any> = {
        ...restAttrs,
        key: String(attrs.multiple),
        modelValue: 'modelValue' in attrs ? attrs.modelValue : attrs.value,
        'onUpdate:modelValue': handleUpdate,
        placeholder: attrs.placeholder ?? '请选择',
        ref: selectRef,
      };

      return h(ElSelect, props, {
        default: () =>
          options.map((option: any) =>
            h(ElOption, {
              disabled: option.disabled,
              key: option.value,
              label: option.label,
              value: option.value,
            }),
          ),
      });
    };
  },
});
