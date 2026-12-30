<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, useAttrs } from 'vue';

import { Tree } from 'ant-design-vue';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

defineOptions({
  name: 'AigenTree',
  // eslint-disable-next-line perfectionist/sort-objects
  inheritAttrs: false,
});

const props = defineProps({
  componentSchema: {
    default: () => ({}),
    type: Object as PropType<ComponentSchema>,
  },
});

const emit = defineEmits<{
  (e: 'check', ...args: any[]): void;
  (e: 'expand', ...args: any[]): void;
  (e: 'select', ...args: any[]): void;
}>();

const attrs = useAttrs();

const rawProps = computed<Record<string, any>>(
  () => props.componentSchema?.props ?? {},
);

const parsedTreeData = computed(() => {
  const val = rawProps.value.treeData;
  if (Array.isArray(val)) {
    return val;
  }
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed: unknown = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
});

const treeProps = computed(() => {
  const { treeData: _treeData, ...rest } = rawProps.value;
  return {
    ...rest,
    ...stripInternalWrapperAttrs(attrs, ['treeData']),
    treeData: parsedTreeData.value,
  };
});

function handleSelect(...args: any[]) {
  emit('select', ...args);
}

function handleCheck(...args: any[]) {
  emit('check', ...args);
}

function handleExpand(...args: any[]) {
  emit('expand', ...args);
}
</script>

<template>
  <Tree
    v-bind="treeProps"
    @check="handleCheck"
    @expand="handleExpand"
    @select="handleSelect"
  />
</template>
