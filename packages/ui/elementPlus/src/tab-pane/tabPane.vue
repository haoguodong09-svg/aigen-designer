<script setup lang="ts">
import type { ComponentSchema } from '@aigen-designer/types';

import { computed, useAttrs } from 'vue';

import { ElTabPane } from 'element-plus';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

defineOptions({
  inheritAttrs: false,
});

const props = defineProps<Props>();

const rawAttrs = useAttrs();

interface Props {
  componentSchema: ComponentSchema;
}

// 获取子组件
const children = computed(() => {
  return props.componentSchema?.children || [];
});

const componentProps = computed(() => {
  const isNonEmpty = (v: unknown): boolean =>
    v !== undefined && v !== null && v !== '';
  const {
    key: rawKey,
    label: rawLabel,
    name: rawName,
    tab: rawTab,
    ...schemaProps
  } = props.componentSchema?.props ?? {};
  const label = isNonEmpty(rawLabel)
    ? rawLabel
    : isNonEmpty(rawTab)
      ? rawTab
      : isNonEmpty(props.componentSchema?.label)
        ? props.componentSchema?.label
        : props.componentSchema?.id;
  const name = isNonEmpty(rawKey)
    ? rawKey
    : isNonEmpty(rawName)
      ? rawName
      : (props.componentSchema?.id ?? props.componentSchema?.label);
  return {
    ...schemaProps,
    ...stripInternalWrapperAttrs(rawAttrs, ['key', 'label', 'name', 'tab']),
    label,
    name,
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
