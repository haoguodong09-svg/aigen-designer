<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, useAttrs } from 'vue';

import { Statistic } from 'ant-design-vue';

import { pickRootAttrs } from '../shared/wrapperAttrs';

defineOptions({
  inheritAttrs: false,
  name: 'AigenStatistic',
});

const props = defineProps({
  componentSchema: {
    default: () => ({}),
    type: Object as PropType<ComponentSchema>,
  },
});
const attrs = useAttrs();
const rootAttrs = computed(() => pickRootAttrs(attrs));

const statisticProps = computed(() => {
  const raw = props.componentSchema?.props ?? {};
  return {
    ...raw,
    title: raw.title ?? props.componentSchema?.label,
  };
});

const valueTooltip = computed(() => {
  const raw = props.componentSchema?.props ?? {};
  const val = raw.value;
  if (val === undefined || val === null || val === '') return undefined;
  let formatted = String(val);
  const num = typeof val === 'number' ? val : Number(val);
  if (
    Number.isFinite(num) &&
    (typeof val === 'number' || /^\s*-?\d+(?:\.\d+)?\s*$/.test(String(val)))
  ) {
    const precision =
      typeof raw.precision === 'number' &&
      Number.isFinite(raw.precision) &&
      raw.precision >= 0
        ? Math.floor(raw.precision)
        : undefined;
    const fixed =
      precision === undefined ? String(num) : num.toFixed(precision);
    const [intPart, decPart] = fixed.split('.');
    const sep =
      typeof raw.groupSeparator === 'string' ? raw.groupSeparator : ',';
    const grouped = sep
      ? intPart.replaceAll(/\B(?=(\d{3})+(?!\d))/g, sep)
      : intPart;
    formatted = decPart === undefined ? grouped : `${grouped}.${decPart}`;
  }
  const prefix = raw.prefix ? `${raw.prefix} ` : '';
  const suffix = raw.suffix ? ` ${raw.suffix}` : '';
  return `${prefix}${formatted}${suffix}`.trim();
});
</script>

<template>
  <div
    :data-aigen-id="rootAttrs['data-aigen-id']"
    :id="rootAttrs.id"
    :style="rootAttrs.style"
    class="aigen-statistic-box"
    :class="[rootAttrs.class]"
    :title="valueTooltip"
  >
    <Statistic class="aigen-statistic" v-bind="statisticProps" />
  </div>
</template>

<style scoped>
.aigen-statistic-box {
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
}

.aigen-statistic {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
}

.aigen-statistic :deep(.ant-statistic-title) {
  margin-bottom: 0;
  font-weight: 500;
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aigen-statistic :deep(.ant-statistic-content) {
  display: flex;
  align-items: baseline;
  flex-wrap: nowrap;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
}

.aigen-statistic :deep(.ant-statistic-content-value) {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aigen-statistic :deep(.ant-statistic-content-prefix),
.aigen-statistic :deep(.ant-statistic-content-suffix) {
  flex-shrink: 0;
}
</style>
