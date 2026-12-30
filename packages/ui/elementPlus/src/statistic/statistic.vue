<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, useAttrs } from 'vue';

import { ElStatistic } from 'element-plus';

import { pickRootAttrs } from '../shared/wrapperAttrs';

defineOptions({
  inheritAttrs: false,
  name: 'AigenElStatistic',
});

const props = defineProps({
  componentSchema: {
    default: () => ({}),
    type: Object as PropType<ComponentSchema>,
  },
});
const attrs = useAttrs();
const rootAttrs = computed(() => pickRootAttrs(attrs));

const rawProps = computed<Record<string, any>>(
  () => props.componentSchema?.props ?? {},
);

const resolvedTitle = computed(
  () => rawProps.value.title ?? props.componentSchema?.label,
);

const coercedValue = computed<{
  isNumeric: boolean;
  numericValue: number;
  rawText: string;
}>(() => {
  const val = rawProps.value.value;
  if (typeof val === 'number' && Number.isFinite(val)) {
    return { isNumeric: true, numericValue: val, rawText: String(val) };
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed !== '') {
      const normalized = trimmed.replaceAll(',', '');
      const parsed = Number(normalized);
      if (Number.isFinite(parsed)) {
        return { isNumeric: true, numericValue: parsed, rawText: trimmed };
      }
    }
    return { isNumeric: false, numericValue: 0, rawText: val };
  }
  if (val && typeof val === 'object') {
    return { isNumeric: true, numericValue: val as any, rawText: String(val) };
  }
  return { isNumeric: false, numericValue: 0, rawText: '' };
});

const formattedNumericPreview = computed(() => {
  if (!coercedValue.value.isNumeric) {
    return coercedValue.value.rawText;
  }
  const num = coercedValue.value.numericValue;
  if (typeof num !== 'number' || !Number.isFinite(num)) {
    return coercedValue.value.rawText;
  }
  const precision =
    typeof rawProps.value.precision === 'number' &&
    rawProps.value.precision >= 0
      ? Math.floor(rawProps.value.precision)
      : undefined;
  const groupSeparator =
    typeof rawProps.value.groupSeparator === 'string'
      ? rawProps.value.groupSeparator
      : ',';
  const decimalSeparator =
    typeof rawProps.value.decimalSeparator === 'string'
      ? rawProps.value.decimalSeparator
      : '.';
  const fixedStr =
    precision === undefined ? String(num) : num.toFixed(precision);
  const [intPart = '', decPart = ''] = fixedStr.split('.');
  const groupedInt = intPart.replaceAll(
    /\B(?=(\d{3})+(?!\d))/g,
    groupSeparator,
  );
  return decPart ? `${groupedInt}${decimalSeparator}${decPart}` : groupedInt;
});

const fullValueTitle = computed(() => {
  const prefix = rawProps.value.prefix ?? '';
  const suffix = rawProps.value.suffix ?? '';
  const body = formattedNumericPreview.value;
  const combined =
    `${prefix}${prefix && body ? ' ' : ''}${body}${suffix && body ? ' ' : ''}${suffix}`.trim();
  return combined || undefined;
});

const elStatisticProps = computed(() => {
  const {
    hidden: _hidden,
    loading: _loading,
    prefix: _prefix,
    suffix: _suffix,
    title: _title,
    value: _value,
    ...rest
  } = rawProps.value;
  const usePreservedFormatter =
    typeof rest.formatter !== 'function' &&
    typeof coercedValue.value.numericValue === 'number' &&
    Number.isFinite(coercedValue.value.numericValue);

  return {
    ...rest,
    ...(usePreservedFormatter
      ? { formatter: () => formattedNumericPreview.value }
      : {}),
    title: resolvedTitle.value,
    value: coercedValue.value.numericValue,
  };
});
</script>

<template>
  <div
    :data-aigen-id="rootAttrs['data-aigen-id']"
    :id="rootAttrs.id"
    :style="rootAttrs.style"
    class="aigen-statistic"
    :class="[rootAttrs.class]"
    :title="fullValueTitle"
  >
    <ElStatistic v-if="coercedValue.isNumeric" v-bind="elStatisticProps">
      <template v-if="rawProps.prefix" #prefix>
        <span>{{ rawProps.prefix }}</span>
      </template>
      <template v-if="rawProps.suffix" #suffix>
        <span>{{ rawProps.suffix }}</span>
      </template>
    </ElStatistic>
    <div v-else class="el-statistic">
      <div v-if="resolvedTitle" class="el-statistic__head">
        {{ resolvedTitle }}
      </div>
      <div class="el-statistic__content">
        <div v-if="rawProps.prefix" class="el-statistic__prefix">
          <span>{{ rawProps.prefix }}</span>
        </div>
        <span class="el-statistic__number" :style="rawProps.valueStyle">
          {{ coercedValue.rawText }}
        </span>
        <div v-if="rawProps.suffix" class="el-statistic__suffix">
          <span>{{ rawProps.suffix }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.aigen-statistic {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
}

.aigen-statistic :deep(.el-statistic) {
  min-width: 0;
  max-width: 100%;
}

.aigen-statistic :deep(.el-statistic__head) {
  margin-bottom: 4px;
  font-weight: 500;
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aigen-statistic :deep(.el-statistic__content) {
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

.aigen-statistic :deep(.el-statistic__number),
.aigen-statistic :deep(.el-statistic__value) {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aigen-statistic :deep(.el-statistic__prefix),
.aigen-statistic :deep(.el-statistic__suffix) {
  flex-shrink: 0;
}
</style>
