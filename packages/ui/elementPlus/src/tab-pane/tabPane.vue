<script setup lang="ts">
import type { ComponentSchema } from '@aigen-designer/types';

import { computed } from 'vue';

import { ElTabPane } from 'element-plus';

interface Props {
  componentSchema: ComponentSchema;
}

const props = defineProps<Props>();

// 获取子组件
const children = computed(() => {
  return props.componentSchema?.children || [];
});

const componentProps = computed(() => {
  const schemaProps = props.componentSchema?.props ?? {};
  return {
    ...schemaProps,
    label:
      schemaProps.label ??
      props.componentSchema?.label ??
      props.componentSchema?.id,
    name: props.componentSchema?.id ?? props.componentSchema?.label,
  };
});
</script>

<template>
  <ElTabPane v-bind="componentProps">
    <slot name="edit-node">
      <slot
        v-for="child in children"
        :key="child.id"
        name="node"
        :component-schema="child"
      ></slot>
    </slot>
  </ElTabPane>
</template>
