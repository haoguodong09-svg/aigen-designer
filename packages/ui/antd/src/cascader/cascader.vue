<script setup lang="ts">
import { computed, useAttrs } from 'vue';

import { Cascader } from 'ant-design-vue';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

defineOptions({
  inheritAttrs: false,
});

const props = withDefaults(
  defineProps<{
    placeholder?: string;
    showCheckedStrategy?: string;
  }>(),
  {
    placeholder: '请选择',
    showCheckedStrategy: 'SHOW_PARENT',
  },
);
const attrs = useAttrs();
const bindAttrs = computed(() =>
  stripInternalWrapperAttrs(attrs, [
    'placeholder',
    'show-checked-strategy',
    'showCheckedStrategy',
  ]),
);
</script>
<template>
  <Cascader
    v-bind="bindAttrs"
    :placeholder="props.placeholder"
    :show-checked-strategy="Cascader[props.showCheckedStrategy]"
  />
</template>
