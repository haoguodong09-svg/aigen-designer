<script setup lang="ts">
import { computed, useAttrs } from 'vue';

import { ElInputNumber } from 'element-plus';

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
  stripInternalWrapperAttrs(rawAttrs, ['placeholder']),
);
</script>

<template>
  <ElInputNumber v-bind="bindAttrs" :placeholder="props.placeholder" />
</template>
