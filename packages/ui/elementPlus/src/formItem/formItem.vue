<script lang="ts" setup>
import { computed, ref, useAttrs } from 'vue';

import { ElFormItem } from 'element-plus';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

defineOptions({
  inheritAttrs: false,
});

const props = defineProps<{
  checkPayload?: FormItemCheckPayload | null;
}>();

type FormItemCheckPayload = {
  message?: string;
  result?: boolean;
};

const rawAttrs = useAttrs();
const attrs = computed<any>(() => {
  const cleanAttrs = stripInternalWrapperAttrs(rawAttrs);
  if (!props.checkPayload) {
    return cleanAttrs;
  }

  return {
    ...cleanAttrs,
    error: props.checkPayload.result
      ? ''
      : (props.checkPayload.message ?? '校验失败'),
    validateStatus: props.checkPayload.result ? 'success' : 'error',
  };
});
const form = ref<any>(null);
</script>
<template>
  <ElFormItem ref="form" v-bind="attrs" :prop="attrs.field">
    <slot></slot>
  </ElFormItem>
</template>
