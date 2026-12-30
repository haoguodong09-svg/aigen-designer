<script setup lang="ts">
import { computed, ref, useAttrs } from 'vue';

import { InputNumber } from 'ant-design-vue';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

defineOptions({
  inheritAttrs: false,
});

const props = withDefaults(
  defineProps<{
    componentSchema?: any;
    placeholder?: string;
  }>(),
  {
    componentSchema: undefined,
    placeholder: '请输入',
  },
);
const rawAttrs = useAttrs();
const bindAttrs = computed(() =>
  stripInternalWrapperAttrs(rawAttrs, ['placeholder']),
);

const inputNumberRef = ref();

defineExpose({
  blur: () => inputNumberRef.value?.blur?.(),
  focus: (options?: any) => inputNumberRef.value?.focus?.(options),
  getNativeRef: () => inputNumberRef.value,
});
</script>

<template>
  <InputNumber
    ref="inputNumberRef"
    v-bind="bindAttrs"
    :placeholder="props.placeholder"
  />
</template>
