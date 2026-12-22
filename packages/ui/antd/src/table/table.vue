<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';
import type { TableProps } from 'ant-design-vue';

import type { PropType } from 'vue';

import { computed, h, inject, ref, useSlots, watch } from 'vue';

import { PAGE_MANAGER_KEY } from '@aigen-designer/hooks';
import {
  createPropBindingScope,
  getValueByPath,
  isJSExpressionBinding,
  resolveBoundValue,
} from '@aigen-designer/utils';
import { Table, theme } from 'ant-design-vue';

import TableCellScope from './TableCellScope.vue';

export interface TableFilterSchema {
  text: string;
  value: boolean | number | string;
}

export interface TableColumnSchema {
  align?: 'center' | 'left' | 'right';
  className?: string;
  colSpan?: number;
  columnType?: 'index' | 'normal';
  customSlot?: boolean;
  dataIndex?: string;
  defaultSortOrder?: '' | 'ascend' | 'descend';
  ellipsis?: boolean;
  filterMode?: 'menu' | 'tree';
  filterMultiple?: boolean;
  filters?: TableFilterSchema[];
  filterSearch?: boolean;
  fixed?: '' | 'left' | 'right';
  key?: string;
  maxWidth?: number;
  minWidth?: number;
  resizable?: boolean;
  responsive?: string[];
  slotName?: string;
  sorter?: boolean;
  sortOrder?: '' | 'ascend' | 'descend';
  title?: string;
  width?: number | string;
}

defineOptions({
  name: 'AigenTable',
});

const props = defineProps({
  componentSchema: {
    default: () => ({}),
    type: Object as PropType<ComponentSchema>,
  },
});

const emit = defineEmits<{
  (e: 'change', ...args: any[]): void;
  (e: 'expand', ...args: any[]): void;
  (e: 'expandedRowsChange', ...args: any[]): void;
  (e: 'resizeColumn', ...args: any[]): void;
  (e: 'rowClick', ...args: any[]): void;
  (e: 'selectionChange', ...args: any[]): void;
}>();

const slots = useSlots();
const pageManager = inject(PAGE_MANAGER_KEY, null);
const { token } = theme.useToken();

const tableThemeVars = computed(() => ({
  '--aigen-table-bg': token.value.colorBgContainer || '#ffffff',
  '--aigen-table-bg-header': token.value.colorFillAlter || '#fafafa',
  '--aigen-table-bg-hover': token.value.colorFillAlter || '#fafafa',
  '--aigen-table-bg-selected': token.value.controlItemBgActive || '#e6f4ff',
}));

const isDesignEditMode = computed(
  () =>
    Boolean(pageManager?.isDesignMode.value) &&
    !pageManager?.isInteractiveMode?.value,
);

const rawProps = computed<Record<string, any>>(
  () => props.componentSchema?.props ?? {},
);

/**
 * 解析嵌套配置对象中可能存在的 JSExpression 绑定
 */
function resolveNestedProp(val: unknown): unknown {
  if (!isJSExpressionBinding(val)) {
    return val;
  }
  return resolveBoundValue(
    val,
    createPropBindingScope({
      funcs: pageManager?.funcs.value ?? {},
      state: pageManager,
      vars: pageManager?.vars.value ?? {},
    }),
  );
}

function parseArrayValue<T = unknown>(val: unknown): T[] | undefined {
  const resolved = resolveNestedProp(val);
  if (Array.isArray(resolved)) {
    return resolved as T[];
  }
  if (typeof resolved === 'string') {
    const trimmed = resolved.trim();
    if (!trimmed) return undefined;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return Array.isArray(parsed) ? (parsed as T[]) : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function parseScrollAxis(val: unknown): number | string | undefined {
  const resolved = resolveNestedProp(val);
  if (resolved === undefined || resolved === null || resolved === '') {
    return undefined;
  }
  if (typeof resolved === 'number') {
    return resolved;
  }
  if (typeof resolved === 'string') {
    const trimmed = resolved.trim();
    if (!trimmed) return undefined;
    if (/^\d+$/.test(trimmed)) {
      return Number(trimmed);
    }
    return trimmed;
  }
  return undefined;
}

const rawColumns = computed<TableColumnSchema[]>(() => {
  const cols = rawProps.value.columns;
  return Array.isArray(cols) ? cols : [];
});

const hasCustomSlotColumn = computed(() =>
  rawColumns.value.some((col) => Boolean(col.customSlot && col.slotName)),
);

function createDefaultSorter(dataIndex: string) {
  return (a: Record<string, any>, b: Record<string, any>) => {
    const va = getValueByPath(a, dataIndex);
    const vb = getValueByPath(b, dataIndex);
    if (va === vb) return 0;
    if (typeof va === 'number' && typeof vb === 'number') {
      return va - vb;
    }
    return String(va ?? '').localeCompare(String(vb ?? ''));
  };
}

const normalizedColumns = computed<TableProps['columns']>(() => {
  return rawColumns.value.map((col, idx) => {
    const key = String(col.key || col.dataIndex || `col_${idx + 1}`);
    const slotName = col.customSlot ? col.slotName || `cell_${key}` : '';
    const isIndex = col.columnType === 'index';

    const antdCol: Record<string, any> = {
      align: col.align || (isIndex ? 'center' : 'left'),
      ellipsis: Boolean(col.ellipsis),
      key,
      title: col.title ?? '',
    };

    if (!isIndex && col.dataIndex) {
      antdCol.dataIndex = col.dataIndex;
    }

    if (col.width !== undefined && col.width !== '') {
      antdCol.width = col.width;
    }
    if (typeof col.minWidth === 'number') {
      antdCol.minWidth = col.minWidth;
    }
    if (typeof col.maxWidth === 'number') {
      antdCol.maxWidth = col.maxWidth;
    }
    if (col.resizable) {
      antdCol.resizable = true;
    }
    if (typeof col.colSpan === 'number') {
      antdCol.colSpan = col.colSpan;
    }
    if (Array.isArray(col.responsive) && col.responsive.length > 0) {
      antdCol.responsive = col.responsive;
    }
    if (col.className) {
      antdCol.className = col.className;
    }

    if (col.fixed === 'left' || col.fixed === 'right') {
      antdCol.fixed = col.fixed;
    }

    if (!isIndex) {
      if (col.sorter) {
        antdCol.sorter = col.dataIndex
          ? createDefaultSorter(col.dataIndex)
          : true;
      }
      if (
        col.defaultSortOrder === 'ascend' ||
        col.defaultSortOrder === 'descend'
      ) {
        antdCol.defaultSortOrder = col.defaultSortOrder;
      }
      if (col.sortOrder === 'ascend' || col.sortOrder === 'descend') {
        antdCol.sortOrder = col.sortOrder;
      }
      if (Array.isArray(col.filters) && col.filters.length > 0) {
        antdCol.filters = col.filters;
        antdCol.filterMultiple = col.filterMultiple !== false;
        antdCol.filterSearch = Boolean(col.filterSearch);
        if (col.filterMode === 'menu' || col.filterMode === 'tree') {
          antdCol.filterMode = col.filterMode;
        }
        if (col.dataIndex) {
          const di = col.dataIndex;
          antdCol.onFilter = (
            value: boolean | number | string,
            record: Record<string, any>,
          ) => getValueByPath(record, di) === value;
        }
      }
    }

    if (isIndex) {
      antdCol.customRender = ({ index }: { index: number }) => index + 1;
    } else if (slotName) {
      antdCol.customRender = ({
        index,
        record,
        text,
      }: {
        index: number;
        record: Record<string, any>;
        text: unknown;
      }) => {
        const slotFn = slots[slotName];
        if (isDesignEditMode.value) {
          if (index > 0) {
            return h(
              'div',
              { class: 'aigen-table-cell-slot-mirror' },
              '同第 1 行插槽',
            );
          }
          return h(
            'div',
            {
              class: 'aigen-table-cell-slot',
              'data-table-slot': slotName,
            },
            slotFn ? slotFn({ column: col, index, record, text }) : undefined,
          );
        }

        return h(
          TableCellScope,
          { record, rowIndex: index, text },
          {
            default: () =>
              h(
                'div',
                { class: 'aigen-table-cell-slot is-runtime' },
                slotFn
                  ? slotFn({ column: col, index, record, text })
                  : undefined,
              ),
          },
        );
      };
    }

    return antdCol;
  });
});

const normalizedDataSource = computed<Record<string, any>[]>(() => {
  return parseArrayValue<Record<string, any>>(rawProps.value.dataSource) ?? [];
});

const effectiveDataSource = computed<Record<string, any>[]>(() => {
  if (normalizedDataSource.value.length > 0) {
    return normalizedDataSource.value;
  }
  // 设计态下若存在列自定义插槽但数据源为空，保留 1 条占位行以便拖入插槽组件
  if (isDesignEditMode.value && hasCustomSlotColumn.value) {
    const rowKey = String(rawProps.value.rowKey || 'id');
    return [
      { __aigenDesignPlaceholder: true, [rowKey]: '__aigen_design_row_0' },
    ];
  }
  return [];
});

const resolvedPagination = computed<false | Record<string, any> | undefined>(
  () => {
    const rawPag = rawProps.value.pagination;
    if (rawPag === false) {
      return false;
    }
    const cfg = rawProps.value.paginationConfig;
    if (!cfg || typeof cfg !== 'object') {
      return typeof rawPag === 'object' && rawPag !== null ? rawPag : true;
    }
    const resolvedCfg: Record<string, any> = {};
    const current = resolveNestedProp(cfg.current);
    const pageSize = resolveNestedProp(cfg.pageSize);
    const total = resolveNestedProp(cfg.total);
    if (typeof current === 'number' && Number.isFinite(current)) {
      resolvedCfg.current = current;
    }
    if (typeof pageSize === 'number' && Number.isFinite(pageSize)) {
      resolvedCfg.pageSize = pageSize;
    }
    if (typeof total === 'number' && Number.isFinite(total)) {
      resolvedCfg.total = total;
    }
    if (cfg.size) {
      resolvedCfg.size = cfg.size;
    }
    if (cfg.position) {
      resolvedCfg.position = Array.isArray(cfg.position)
        ? cfg.position
        : [cfg.position];
    }
    if (cfg.showSizeChanger !== undefined) {
      resolvedCfg.showSizeChanger = Boolean(cfg.showSizeChanger);
    }
    if (cfg.showQuickJumper !== undefined) {
      resolvedCfg.showQuickJumper = Boolean(cfg.showQuickJumper);
    }
    if (cfg.simple !== undefined) {
      resolvedCfg.simple = Boolean(cfg.simple);
    }
    if (cfg.hideOnSinglePage !== undefined) {
      resolvedCfg.hideOnSinglePage = Boolean(cfg.hideOnSinglePage);
    }

    if (typeof rawPag === 'object' && rawPag !== null) {
      return { ...resolvedCfg, ...rawPag };
    }
    return Object.keys(resolvedCfg).length > 0 ? resolvedCfg : true;
  },
);

let warnedEmptyWithTotal = false;
watch(
  () => [
    isDesignEditMode.value,
    normalizedDataSource.value.length,
    resolvedPagination.value && typeof resolvedPagination.value === 'object'
      ? Number(resolvedPagination.value.total)
      : 0,
  ],
  ([designMode, len, total]) => {
    if (!designMode && len === 0 && typeof total === 'number' && total > 0) {
      if (!warnedEmptyWithTotal) {
        warnedEmptyWithTotal = true;
        console.warn(
          `[Aigen Table] dataSource 为空但 pagination.total=${total} > 0，请检查数据源绑定、筛选/切片逻辑或 vars 初始化。`,
        );
      }
    } else if (typeof len === 'number' && (len > 0 || total === 0)) {
      warnedEmptyWithTotal = false;
    }
  },
  { immediate: true },
);

const localSelectedRowKeys = ref<(number | string)[]>([]);

watch(
  () => rawProps.value.rowSelectionConfig?.selectedRowKeys,
  (val) => {
    const parsed = parseArrayValue<number | string>(val);
    if (parsed) {
      localSelectedRowKeys.value = parsed;
    }
  },
  { immediate: true },
);

const resolvedRowSelection = computed(() => {
  const rawSelection = rawProps.value.rowSelection;
  if (!rawProps.value.rowSelectionEnabled && !rawSelection) {
    return undefined;
  }
  const cfg = rawProps.value.rowSelectionConfig ?? {};
  const boundKeys = parseArrayValue<number | string>(cfg.selectedRowKeys);

  const selection: Record<string, any> = {
    ...(typeof rawSelection === 'object' && rawSelection !== null
      ? rawSelection
      : {}),
    checkStrictly: cfg.checkStrictly !== false,
    hideSelectAll: Boolean(cfg.hideSelectAll),
    onChange: (selectedKeys: (number | string)[], selectedRows: any[]) => {
      localSelectedRowKeys.value = selectedKeys;
      emit('selectionChange', selectedKeys, selectedRows);
    },
    preserveSelectedRowKeys: Boolean(cfg.preserveSelectedRowKeys),
    selectedRowKeys: boundKeys ?? localSelectedRowKeys.value,
    type: cfg.type || 'checkbox',
  };

  if (cfg.columnWidth !== undefined && cfg.columnWidth !== '') {
    const w = Number(cfg.columnWidth);
    selection.columnWidth = Number.isFinite(w) ? w : cfg.columnWidth;
  }
  if (cfg.columnTitle) {
    selection.columnTitle = cfg.columnTitle;
  }
  if (cfg.fixed === 'left') {
    selection.fixed = true;
  }

  return selection;
});

const resolvedScroll = computed(() => {
  const rawScroll = rawProps.value.scroll;
  if (!rawScroll || typeof rawScroll !== 'object') {
    return undefined;
  }
  const x = parseScrollAxis(rawScroll.x);
  const y = parseScrollAxis(rawScroll.y);
  const next: Record<string, any> = {};
  if (x !== undefined) next.x = x;
  if (y !== undefined) next.y = y;
  if (rawScroll.scrollToFirstRowOnChange !== undefined) {
    next.scrollToFirstRowOnChange = Boolean(rawScroll.scrollToFirstRowOnChange);
  }
  return Object.keys(next).length > 0 ? next : undefined;
});

const resolvedSortDirections = computed(() => {
  const val = rawProps.value.sortDirections;
  if (Array.isArray(val) && val.length > 0) {
    return val;
  }
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed: unknown = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
});

const resolvedLocale = computed(() => {
  const emptyText = rawProps.value.emptyText;
  if (!emptyText && !rawProps.value.locale) {
    return undefined;
  }
  return {
    ...(typeof rawProps.value.locale === 'object' ? rawProps.value.locale : {}),
    ...(emptyText ? { emptyText } : {}),
  };
});

function hasTableSlot(name: string): boolean {
  return Boolean(slots[name] || props.componentSchema?.slots?.[name]);
}

const activeSimpleSlots = computed(() =>
  (['title', 'footer', 'emptyText', 'summary'] as const).filter((name) =>
    hasTableSlot(name),
  ),
);

const hasExpandedRowSlot = computed(() => hasTableSlot('expandedRowRender'));

const tableBindProps = computed(() => {
  const {
    columns: _columns,
    dataSource: _dataSource,
    emptyText: _emptyText,
    expandedRowKeys,
    expandFixed,
    locale: _locale,
    pagination: _pagination,
    paginationConfig: _paginationConfig,
    rowSelection: _rowSelection,
    rowSelectionConfig: _rowSelectionConfig,
    rowSelectionEnabled: _rowSelectionEnabled,
    scroll: _scroll,
    sortDirections: _sortDirections,
    ...rest
  } = rawProps.value;

  const parsedExpandedKeys = parseArrayValue<number | string>(expandedRowKeys);

  return {
    ...rest,
    ...(parsedExpandedKeys ? { expandedRowKeys: parsedExpandedKeys } : {}),
    ...(expandFixed ? { expandFixed } : {}),
    ...(resolvedLocale.value ? { locale: resolvedLocale.value } : {}),
    ...(resolvedScroll.value ? { scroll: resolvedScroll.value } : {}),
    ...(resolvedSortDirections.value
      ? { sortDirections: resolvedSortDirections.value }
      : {}),
    customRow: (record: Record<string, any>, index?: number) => ({
      onClick: (event: MouseEvent) => {
        if (!isDesignEditMode.value) {
          emit('rowClick', record, index, event);
        }
      },
    }),
    pagination: resolvedPagination.value,
    rowKey: rawProps.value.rowKey || 'id',
    ...(resolvedRowSelection.value
      ? { rowSelection: resolvedRowSelection.value }
      : {}),
  };
});

function handleTableChange(...args: any[]) {
  emit('change', ...args);
}

function handleResizeColumn(...args: any[]) {
  emit('resizeColumn', ...args);
}

function handleExpand(...args: any[]) {
  emit('expand', ...args);
}

function handleExpandedRowsChange(...args: any[]) {
  emit('expandedRowsChange', ...args);
}
</script>

<template>
  <div class="aigen-antd-table-wrap" :style="tableThemeVars">
    <Table
      v-bind="tableBindProps"
      :columns="normalizedColumns"
      :data-source="effectiveDataSource"
      @change="handleTableChange"
      @expand="handleExpand"
      @expanded-rows-change="handleExpandedRowsChange"
      @resize-column="handleResizeColumn"
    >
      <template v-for="slotKey in activeSimpleSlots" :key="slotKey" #[slotKey]>
        <div
          class="aigen-table-extra-slot"
          :class="{ 'is-runtime': !isDesignEditMode }"
        >
          <slot :name="slotKey"></slot>
        </div>
      </template>

      <template
        v-if="hasExpandedRowSlot"
        #expandedRowRender="{ record, index }"
      >
        <template v-if="isDesignEditMode">
          <div v-if="index === 0" class="aigen-table-cell-slot">
            <slot
              name="expandedRowRender"
              :record="record"
              :index="index"
            ></slot>
          </div>
          <div v-else class="aigen-table-cell-slot-mirror">
            同第 1 行展开插槽
          </div>
        </template>
        <TableCellScope
          v-else
          :record="record"
          :row-index="index"
          :text="undefined"
        >
          <div class="aigen-table-cell-slot is-runtime">
            <slot
              name="expandedRowRender"
              :record="record"
              :index="index"
            ></slot>
          </div>
        </TableCellScope>
      </template>
    </Table>
  </div>
</template>

<style scoped lang="less">
.aigen-antd-table-wrap {
  width: 100%;
}

// 固定列（left / right）使用 Antd 主题 token 设置不透明背景、层级与边缘阴影，
// 防止宽表横向滚动或局部重绘时相邻列文字穿透操作列
:deep(.ant-table-cell-fix-left),
:deep(.ant-table-cell-fix-right) {
  background: var(--aigen-table-bg, #ffffff) !important;
  z-index: 2;
  overflow: hidden;
}

:deep(.ant-table-thead > tr > .ant-table-cell-fix-left),
:deep(.ant-table-thead > tr > .ant-table-cell-fix-right) {
  background: var(--aigen-table-bg-header, #fafafa) !important;
  z-index: 3;
}

:deep(.ant-table-tbody > tr.ant-table-row:hover > .ant-table-cell-fix-left),
:deep(.ant-table-tbody > tr.ant-table-row:hover > .ant-table-cell-fix-right) {
  background: var(--aigen-table-bg-hover, #fafafa) !important;
}

:deep(.ant-table-tbody > tr.ant-table-row-selected > .ant-table-cell-fix-left),
:deep(
  .ant-table-tbody > tr.ant-table-row-selected > .ant-table-cell-fix-right
) {
  background: var(--aigen-table-bg-selected, #e6f4ff) !important;
}

:deep(.ant-table-cell-fix-right-first::after) {
  box-shadow: inset -10px 0 8px -8px rgba(5, 5, 5, 0.08);
}

:deep(.ant-table-cell-fix-left-last::after) {
  box-shadow: inset 10px 0 8px -8px rgba(5, 5, 5, 0.08);
}

:deep(.ant-table-cell-fix-right .aigen-table-cell-slot.is-runtime),
:deep(.ant-table-cell-fix-left .aigen-table-cell-slot.is-runtime) {
  flex-wrap: nowrap;
  white-space: nowrap;
}

:deep(.aigen-table-cell-slot),
:deep(.aigen-table-extra-slot) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 72px;
  min-height: 34px;
  width: 100%;
}

:deep(.aigen-table-cell-slot:not(.is-runtime)),
:deep(.aigen-table-extra-slot:not(.is-runtime)) {
  padding: 2px 4px;
  border: 1px dashed
    color-mix(in oklch, var(--aigen-primary, #1677ff) 35%, transparent);
  border-radius: 4px;
  background: color-mix(
    in oklch,
    var(--aigen-primary, #1677ff) 3%,
    transparent
  );
}

:deep(
  .aigen-table-cell-slot:not(.is-runtime) > .aigen-draggable-range.is-empty
),
:deep(
  .aigen-table-extra-slot:not(.is-runtime) > .aigen-draggable-range.is-empty
) {
  width: 100%;
  min-height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
}

:deep(
  .aigen-table-cell-slot:not(.is-runtime)
    > .aigen-draggable-range.is-empty::after
),
:deep(
  .aigen-table-extra-slot:not(.is-runtime)
    > .aigen-draggable-range.is-empty::after
) {
  content: '拖入组件';
  font-size: 11px;
  color: var(--aigen-text-helper, #94a3b8);
  pointer-events: none;
}

:deep(.aigen-table-cell-slot-mirror) {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 28px;
  padding: 2px 6px;
  border: 1px dashed var(--aigen-border, #e2e8f0);
  border-radius: 4px;
  color: var(--aigen-text-helper, #94a3b8);
  font-size: 11px;
  pointer-events: none;
  user-select: none;
}
</style>
