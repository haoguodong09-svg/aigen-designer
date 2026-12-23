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
  <Statistic class="aigen-statistic" v-bind="statisticProps" />
</template>

<style scoped>
.aigen-statistic {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.aigen-statistic :deep(.ant-statistic-title) {
  margin-bottom: 0;
  font-weight: 500;
  line-height: 1.4;
}

.aigen-statistic :deep(.ant-statistic-content) {
  font-weight: 600;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
}
</style>
