<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed } from 'vue';

import { Statistic } from 'ant-design-vue';

defineOptions({
  name: 'AigenStatistic',
});

const props = defineProps({
  componentSchema: {
    default: () => ({}),
    type: Object as PropType<ComponentSchema>,
  },
});

const statisticProps = computed(() => {
  const raw = props.componentSchema?.props ?? {};
  return {
    ...raw,
    title: raw.title ?? props.componentSchema?.label,
  };
});
</script>

<template>
  <Statistic v-bind="statisticProps" />
</template>
