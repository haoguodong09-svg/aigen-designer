<script setup lang="ts">
import type { ComponentSchema } from '@aigen-designer/types';

import { computed, ref, useAttrs } from 'vue';

import { Form, Select } from 'ant-design-vue';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

defineOptions({
  inheritAttrs: false,
});

const props = withDefaults(
  defineProps<{
    componentSchema?: ComponentSchema;
    options?: Array<Record<string, unknown>>;
    placeholder?: string;
  }>(),
  {
    componentSchema: undefined,
    options: () => [],
    placeholder: '请选择',
  },
);
// 显式声明 change 事件：阻止父级透传的 onChange 通过 fallthrough attrs 与本组件 @change 合并成数组，
// 避免触发 Ant Design Vue Select 的 prop 校验警告（Expected Function, got Array）
const emit = defineEmits<{
  change: [value: unknown, option: unknown];
}>();
const rawAttrs = useAttrs();
const bindAttrs = computed(() =>
  stripInternalWrapperAttrs(rawAttrs, ['options', 'placeholder']),
);

const formItemContext = Form.useInjectFormItemContext();
const selectRef = ref<{ blur?: () => void; focus?: () => void }>();
const dynamicOptions = ref<Array<Record<string, unknown>> | null>(null);

const currentOptions = computed(() => {
  return dynamicOptions.value ?? props.options ?? [];
});

function handleChange(value: unknown, option: unknown) {
  formItemContext?.onFieldChange?.();
  emit('change', value, option);
}

defineExpose({
  blur: () => selectRef.value?.blur?.(),
  clear: () => {
    // antd select 支持直接重置或失焦
    selectRef.value?.blur?.();
  },
  focus: () => selectRef.value?.focus?.(),
  getNativeRef: () => selectRef.value,
  setOptions: (opts: Array<Record<string, unknown>>) => {
    dynamicOptions.value = opts;
    if (props.componentSchema?.props) {
      props.componentSchema.props.options = opts;
    }
  },
});
</script>

<template>
  <Select
    ref="selectRef"
    v-bind="bindAttrs"
    :options="currentOptions"
    :placeholder="props.placeholder"
    @change="handleChange"
  />
</template>
