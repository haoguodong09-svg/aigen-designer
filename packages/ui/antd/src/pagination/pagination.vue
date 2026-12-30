<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import { computed, ref, useAttrs, watch } from 'vue';

import { Pagination } from 'ant-design-vue';

import { pickRootAttrs } from '../shared/wrapperAttrs';

defineOptions({
  inheritAttrs: false,
  name: 'AigenPagination',
});

const props = defineProps({
  componentSchema: {
    default: () => ({}),
    type: Object as PropType<ComponentSchema>,
  },
});
const emit = defineEmits<{
  (e: 'change', page: number, pageSize: number): void;
  (e: 'showSizeChange', current: number, size: number): void;
  (e: 'update:current', page: number): void;
  (e: 'update:pageSize', size: number): void;
}>();
const attrs = useAttrs();
const rootAttrs = computed(() => pickRootAttrs(attrs));

const rawProps = computed<Record<string, any>>(
  () => props.componentSchema?.props ?? {},
);

const localCurrent = ref<number>(1);
const localPageSize = ref<number>(10);

watch(
  () => [rawProps.value.current, rawProps.value.defaultCurrent],
  ([cur, defCur]) => {
    const next = typeof cur === 'number' ? cur : defCur;
    if (typeof next === 'number' && Number.isFinite(next) && next >= 1) {
      localCurrent.value = next;
    }
  },
  { immediate: true },
);

watch(
  () => [rawProps.value.pageSize, rawProps.value.defaultPageSize],
  ([ps, defPs]) => {
    const next = typeof ps === 'number' ? ps : defPs;
    if (typeof next === 'number' && Number.isFinite(next) && next >= 1) {
      localPageSize.value = next;
    }
  },
  { immediate: true },
);

const resolvedPageSizeOptions = computed<(number | string)[] | undefined>(
  () => {
    const val = rawProps.value.pageSizeOptions;
    if (Array.isArray(val) && val.length > 0) {
      return val;
    }
    if (typeof val === 'string' && val.trim()) {
      try {
        const parsed: unknown = JSON.parse(val);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed as (number | string)[];
        }
      } catch {
        const tokens = val
          .split(/[,，\s]+/)
          .map((item) => item.trim())
          .filter(Boolean);
        return tokens.length > 0 ? tokens : undefined;
      }
    }
    return undefined;
  },
);

const resolvedShowTotal = computed(() => {
  const tpl = rawProps.value.showTotalTemplate;
  if (typeof tpl !== 'string' || !tpl.trim()) {
    return undefined;
  }
  return (total: number, range: [number, number]) => {
    if (total <= 0 && (tpl.includes('{start}') || tpl.includes('{end}'))) {
      return `共 ${Math.max(0, total)} 条`;
    }
    return tpl
      .replaceAll('{total}', String(total))
      .replaceAll('{start}', String(range[0]))
      .replaceAll('{end}', String(range[1]));
  };
});

const alignStyle = computed(() => {
  const align = rawProps.value.align || 'right';
  let justifyContent = 'flex-end';
  if (align === 'left') {
    justifyContent = 'flex-start';
  } else if (align === 'center') {
    justifyContent = 'center';
  }
  return { justifyContent };
});

const warnedInvalidTotals = new Set<string>();
function warnInvalidTotal(val: unknown): void {
  const sig = `${typeof val}:${String(val)}`;
  if (warnedInvalidTotals.has(sig)) return;
  if (warnedInvalidTotals.size >= 20) warnedInvalidTotals.clear();
  warnedInvalidTotals.add(sig);
  console.warn(
    `[Aigen Pagination] props.total 不是有效非负数字（收到 ${typeof val}: ${String(val)}），已按 0 展示；请检查 vars.total 或绑定表达式。`,
  );
}

const resolvedTotal = computed(() => {
  const rawTotal = rawProps.value.total;
  if (
    typeof rawTotal === 'number' &&
    Number.isFinite(rawTotal) &&
    rawTotal >= 0
  ) {
    return rawTotal;
  }
  if (rawTotal !== undefined && rawTotal !== null) {
    warnInvalidTotal(rawTotal);
  }
  return 0;
});

const paginationBindProps = computed(() => {
  const {
    align: _align,
    current: _current,
    pageSize: _pageSize,
    pageSizeOptions: _pageSizeOptions,
    showTotal: _showTotal,
    showTotalTemplate: _showTotalTemplate,
    total: _total,
    ...rest
  } = rawProps.value;

  return {
    ...rest,
    ...(resolvedPageSizeOptions.value
      ? { pageSizeOptions: resolvedPageSizeOptions.value }
      : {}),
    ...(resolvedShowTotal.value ? { showTotal: resolvedShowTotal.value } : {}),
    current: localCurrent.value,
    pageSize: localPageSize.value,
    total: resolvedTotal.value,
  };
});

function handleChange(page: number, pageSize: number) {
  localCurrent.value = page;
  localPageSize.value = pageSize;
  emit('update:current', page);
  emit('update:pageSize', pageSize);
  emit('change', page, pageSize);
}

function handleShowSizeChange(current: number, size: number) {
  localCurrent.value = current;
  localPageSize.value = size;
  emit('update:current', current);
  emit('update:pageSize', size);
  emit('showSizeChange', current, size);
}
</script>

<template>
  <div
    :data-aigen-id="rootAttrs['data-aigen-id']"
    :id="rootAttrs.id"
    class="aigen-antd-pagination-wrap"
    :class="[rootAttrs.class]"
    :style="[alignStyle, rootAttrs.style]"
  >
    <Pagination
      v-bind="paginationBindProps"
      @change="handleChange"
      @show-size-change="handleShowSizeChange"
    />
  </div>
</template>

<style scoped>
.aigen-antd-pagination-wrap {
  display: flex;
  align-items: center;
  width: 100%;
  padding: 4px 0;
}
</style>
