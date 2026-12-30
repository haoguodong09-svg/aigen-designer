<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, useAttrs } from 'vue';

import { Breadcrumb, BreadcrumbItem } from 'ant-design-vue';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

interface BreadcrumbItemData {
  href?: string;
  title: string;
}

defineOptions({
  name: 'AigenBreadcrumb',
  // eslint-disable-next-line perfectionist/sort-objects
  inheritAttrs: false,
});

const props = defineProps({
  componentSchema: {
    default: () => ({}),
    type: Object as PropType<ComponentSchema>,
  },
});
const attrs = useAttrs();
const bindAttrs = computed(() =>
  stripInternalWrapperAttrs(attrs, ['items', 'separator']),
);

const rawProps = computed<Record<string, any>>(
  () => props.componentSchema?.props ?? {},
);

const parsedItems = computed<BreadcrumbItemData[]>(() => {
  const items = rawProps.value.items;
  if (Array.isArray(items)) {
    return items;
  }
  if (typeof items === 'string' && items.trim()) {
    try {
      const parsed: unknown = JSON.parse(items);
      return Array.isArray(parsed) ? (parsed as BreadcrumbItemData[]) : [];
    } catch {
      return [];
    }
  }
  return [];
});
</script>

<template>
  <Breadcrumb v-bind="bindAttrs" :separator="rawProps.separator || '/'">
    <BreadcrumbItem v-for="(item, idx) in parsedItems" :key="idx">
      <a v-if="item.href" :href="item.href">{{ item.title }}</a>
      <span v-else>{{ item.title }}</span>
    </BreadcrumbItem>
  </Breadcrumb>
</template>
