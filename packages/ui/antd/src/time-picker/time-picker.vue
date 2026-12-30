<script setup lang="ts">
import { computed, useAttrs } from 'vue';

import { TimePicker } from 'ant-design-vue';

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
</script>

<template>
  <TimePicker v-bind="bindAttrs" :placeholder="props.placeholder" />
</template>
