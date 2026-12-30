<script setup lang="ts">
import { computed, ref, useAttrs } from 'vue';

import { ElCascader } from 'element-plus';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

defineOptions({
  inheritAttrs: false,
});

const props = withDefaults(
  defineProps<{
    placeholder?: string;
  }>(),
  {
    placeholder: '请选择',
  },
);
const rawAttrs = useAttrs();
const bindAttrs = computed(() =>
  stripInternalWrapperAttrs(rawAttrs, ['placeholder']),
);

const cascaderRef = ref<InstanceType<typeof ElCascader> | null>(null);

defineExpose({
  getCheckedNodes: (leafOnly = false) =>
    cascaderRef.value?.getCheckedNodes?.(leafOnly),
  getNativeRef: () => cascaderRef.value,
  togglePopperVisible: (visible?: boolean) =>
    cascaderRef.value?.togglePopperVisible?.(visible),
});
</script>

<template>
  <ElCascader
    ref="cascaderRef"
    v-bind="bindAttrs"
    :placeholder="props.placeholder"
  />
</template>
