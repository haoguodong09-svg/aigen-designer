<script setup lang="ts">
import { ref } from 'vue';

import { ElInput } from 'element-plus';

const props = withDefaults(
  defineProps<{
    placeholder?: string;
  }>(),
  {
    placeholder: '请输入',
  },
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
  <ElInput ref="textareaRef" :placeholder="props.placeholder" type="textarea" />
</template>
