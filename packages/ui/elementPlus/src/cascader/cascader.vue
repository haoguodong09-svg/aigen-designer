<script setup lang="ts">
import { ref } from 'vue';

import { ElCascader } from 'element-plus';

const props = withDefaults(
  defineProps<{
    placeholder?: string;
  }>(),
  {
    placeholder: '请选择',
  },
);

const cascaderRef = ref<InstanceType<typeof ElCascader> | null>(null);

defineExpose({
  getCheckedNodes: (leafOnly?: boolean) =>
    cascaderRef.value?.getCheckedNodes?.(leafOnly),
  getNativeRef: () => cascaderRef.value,
  togglePopperVisible: (visible?: boolean) =>
    cascaderRef.value?.togglePopperVisible?.(visible),
});
</script>

<template>
  <ElCascader ref="cascaderRef" :placeholder="props.placeholder" />
</template>
