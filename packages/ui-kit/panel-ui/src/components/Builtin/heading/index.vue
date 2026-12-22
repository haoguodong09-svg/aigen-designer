<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import { computed } from 'vue';

const props = defineProps<{
  componentSchema?: ComponentSchema;
  tag?: string;
  text?: string;
}>();

const VALID_HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

const resolvedTag = computed(() => {
  const raw = props.tag ?? props.componentSchema?.props?.tag ?? 'h2';
  return VALID_HEADING_TAGS.has(raw) ? raw : 'h2';
});

const DEFAULT_HEADING_TEXT = '标题文本';
const DEFAULT_HEADING_LABEL = '标题';

const resolvedText = computed(() => {
  const explicitText = props.text ?? props.componentSchema?.props?.text;
  const schemaLabel = props.componentSchema?.label;
  // 兼容方案 A：当 props.text 未配置或仍为默认占位文本，且 schema.label 已写入业务标题时自动回退
  if (
    (!explicitText || explicitText === DEFAULT_HEADING_TEXT) &&
    typeof schemaLabel === 'string' &&
    schemaLabel.trim() &&
    schemaLabel !== DEFAULT_HEADING_LABEL
  ) {
    return schemaLabel;
  }
  return explicitText ?? DEFAULT_HEADING_TEXT;
});
</script>
<template>
  <component :is="resolvedTag" class="aigen-builtin-heading m-0">
    {{ resolvedText }}
  </component>
</template>
<style scoped>
.aigen-builtin-heading {
  font-weight: 600;
  line-height: 1.4;
  color: var(--aigen-text-main, #1e293b);
}
</style>
