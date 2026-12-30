<script lang="ts" setup>
import { computed } from 'vue';

import { provideTableRowScope } from '@aigen-designer/hooks';

defineOptions({
  inheritAttrs: false,
});

const props = defineProps<{
  record: Record<string, any>;
  rowIndex: number;
  text: unknown;
}>();

provideTableRowScope(
  computed(() => ({
    record: props.record,
    row: props.record,
    rowIndex: props.rowIndex,
    text: props.text,
  })),
);
</script>

<template>
  <slot></slot>
</template>
