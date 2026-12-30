<script setup lang="ts">
import { computed, ref, useAttrs } from 'vue';

import { ElInput } from 'element-plus';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

defineOptions({
  inheritAttrs: false,
});

const props = withDefaults(
  defineProps<{
    placeholder?: string;
  }>(),
  {
    placeholder: '请输入',
  },
);
const rawAttrs = useAttrs();
const bindAttrs = computed(() =>
  stripInternalWrapperAttrs(rawAttrs, ['placeholder', 'type']),
);

const textareaRef = ref<InstanceType<typeof ElInput> | null>(null);

defineExpose({
  blur: () => textareaRef.value?.blur?.(),
  clear: () => textareaRef.value?.clear?.(),
  focus: () => textareaRef.value?.focus?.(),
  getNativeRef: () => textareaRef.value,
  select: () => textareaRef.value?.select?.(),
});
</script>

<template>
  <ElInput
    ref="textareaRef"
    v-bind="bindAttrs"
    :placeholder="props.placeholder"
    type="textarea"
  />
</template>
