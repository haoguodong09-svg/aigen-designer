<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, ref, useAttrs, watch } from 'vue';

import { Steps } from 'ant-design-vue';

import { stripInternalWrapperAttrs } from '../shared/wrapperAttrs';

defineOptions({
  name: 'AigenSteps',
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
  (e: 'change', current: number): void;
  (e: 'update:current', current: number): void;
}>();

const attrs = useAttrs();

const rawProps = computed<Record<string, any>>(
  () => props.componentSchema?.props ?? {},
);

const localCurrent = ref<number>(0);

watch(
  () => rawProps.value.current,
  (val) => {
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      localCurrent.value = val;
    }
  },
  { immediate: true },
);

const parsedItems = computed(() => {
  const items = rawProps.value.items;
  if (Array.isArray(items)) {
    return items;
  }
  if (typeof items === 'string' && items.trim()) {
    try {
      const parsed: unknown = JSON.parse(items);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
});

const stepsProps = computed(() => {
  const { current: _current, items: _items, ...rest } = rawProps.value;
  return {
    ...rest,
    ...stripInternalWrapperAttrs(attrs, ['current', 'items']),
    current: localCurrent.value,
    items: parsedItems.value,
  };
});

function handleChange(current: number) {
  localCurrent.value = current;
  emit('update:current', current);
  emit('change', current);
}
</script>

<template>
  <Steps v-bind="stepsProps" @change="handleChange" />
</template>
