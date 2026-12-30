<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, useAttrs } from 'vue';

import { Descriptions, DescriptionsItem } from 'ant-design-vue';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

interface DescriptionItemData {
  label?: string;
  span?: number;
  value?: number | string;
}

defineOptions({
  inheritAttrs: false,
  name: 'AigenDescriptions',
});

const props = defineProps({
  componentSchema: {
    default: () => ({}),
    type: Object as PropType<ComponentSchema>,
  },
});

const attrs = useAttrs();

const rawProps = computed<Record<string, any>>(
  () => props.componentSchema?.props ?? {},
);

const parsedItems = computed<DescriptionItemData[]>(() => {
  const items = rawProps.value.items;
  if (Array.isArray(items)) {
    return items;
  }
  if (typeof items === 'string' && items.trim()) {
    try {
      const parsed: unknown = JSON.parse(items);
      return Array.isArray(parsed) ? (parsed as DescriptionItemData[]) : [];
    } catch {
      return [];
    }
  }
  return [];
});

const descriptionsProps = computed(() => {
  const { items: _items, ...rest } = rawProps.value;
  return {
    ...rest,
    ...stripInternalWrapperAttrs(attrs, ['items', 'title']),
    title: rawProps.value.title || undefined,
  };
});
</script>

<template>
  <Descriptions v-bind="descriptionsProps">
    <DescriptionsItem
      v-for="(item, idx) in parsedItems"
      :key="idx"
      :label="item.label ?? ''"
      :span="item.span"
    >
      {{ item.value ?? '' }}
    </DescriptionsItem>
  </Descriptions>
</template>
