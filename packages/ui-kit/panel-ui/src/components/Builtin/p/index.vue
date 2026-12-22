<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import { computed } from 'vue';

const props = defineProps<{
  componentSchema?: ComponentSchema;
  text?: unknown;
}>();

const DEFAULT_PARAGRAPH_TEXT = '这是一段文本内容';
const DEFAULT_PARAGRAPH_LABEL = '段落';

const resolvedText = computed(() => {
  const explicitText = props.text ?? props.componentSchema?.props?.text;
  const schemaLabel = props.componentSchema?.label;
  if (
    (!explicitText || explicitText === DEFAULT_PARAGRAPH_TEXT) &&
    typeof schemaLabel === 'string' &&
    schemaLabel.trim() &&
    schemaLabel !== DEFAULT_PARAGRAPH_LABEL
  ) {
    return schemaLabel;
  }
  return explicitText ?? DEFAULT_PARAGRAPH_TEXT;
});
</script>
<template>
  <p class="aigen-builtin-p m-0">
    {{ resolvedText }}
  </p>
</template>
