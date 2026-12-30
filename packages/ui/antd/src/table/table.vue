<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';
import type { TableProps } from 'ant-design-vue';

import type { PropType } from 'vue';

import { computed, h, inject, ref, useAttrs, useSlots, watch } from 'vue';

import { PAGE_MANAGER_KEY } from '@aigen-designer/hooks';
import {
  createPropBindingScope,
  getValueByPath,
  isJSExpressionBinding,
  resolveBoundValue,
} from '@aigen-designer/utils';
import { Table, theme } from 'ant-design-vue';

import { pickRootAttrs } from '../shared/wrapperAttrs';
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
  defaultSortOrder?: '' | 'ascend' | 'ascending' | 'descend' | 'descending';
  ellipsis?: boolean;
  filteredValue?: any[] | null;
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
  sorter?: boolean | Record<string, any>;
  sortOrder?:
    | ''
    | 'ascend'
    | 'ascending'
    | 'descend'
    | 'descending'
    | false
    | null;
  title?: string;
  width?: number | string;
}

type AntdSortOrder = 'ascend' | 'descend' | null;

export interface TableSortState {
  columnKey?: string;
  field?: string;
  order?: '' | 'ascend' | 'ascending' | 'descend' | 'descending' | false | null;
  prop?: string;
}

defineOptions({
  inheritAttrs: false,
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

const attrs = useAttrs();
const rootAttrs = computed(() => pickRootAttrs(attrs));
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
      forms: pageManager?.forms?.value ?? {},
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

function parseColumnWidth(val: unknown): number | string | undefined {
  const resolved = resolveNestedProp(val);
  if (resolved === undefined || resolved === null || resolved === '') {
    return undefined;
  }
  if (typeof resolved === 'number') {
    return Number.isFinite(resolved) ? resolved : undefined;
  }
  if (typeof resolved === 'string') {
    const trimmed = resolved.trim();
    if (!trimmed) return undefined;
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      return Number(trimmed);
    }
    return trimmed;
  }
  return undefined;
}

function normalizeSortOrderValue(val: unknown): {
  controlled: boolean;
  order: AntdSortOrder;
} {
  const resolved = resolveNestedProp(val);
  if (resolved === 'ascend' || resolved === 'ascending') {
    return { controlled: true, order: 'ascend' };
  }
  if (resolved === 'descend' || resolved === 'descending') {
    return { controlled: true, order: 'descend' };
  }
  if (resolved === null || resolved === false) {
    return { controlled: true, order: null };
  }
  return { controlled: false, order: null };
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
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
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

const hasFixedColumn = computed(() => {
  if (
    rawColumns.value.some(
      (col) => col.fixed === 'left' || col.fixed === 'right',
    )
  ) {
    return true;
  }
  if (
    (rawProps.value.rowSelectionEnabled || rawProps.value.rowSelection) &&
    (rawProps.value.rowSelectionConfig?.fixed === 'left' ||
      (typeof rawProps.value.rowSelection === 'object' &&
        Boolean(rawProps.value.rowSelection?.fixed)))
  ) {
    return true;
  }
  return (
    rawProps.value.expandFixed === 'left' ||
    rawProps.value.expandFixed === 'right' ||
    rawProps.value.expandFixed === true
  );
});

const hasCustomSlotColumn = computed(() =>
  rawColumns.value.some((col) => Boolean(col.customSlot && col.slotName)),
);

function seedDefaultSortMap(
  cols: TableColumnSchema[],
): Record<string, AntdSortOrder> {
  const next: Record<string, AntdSortOrder> = {};
  cols.forEach((col, idx) => {
    if (col.columnType === 'index' || !col.sorter) return;
    const key = String(col.key || col.dataIndex || `col_${idx + 1}`);
    const def = normalizeSortOrderValue(col.defaultSortOrder);
    if (def.order) {
      next[key] = def.order;
    }
  });
  return next;
}

const innerSortMap = ref<Record<string, AntdSortOrder>>(
  seedDefaultSortMap(rawColumns.value),
);
const innerFilteredMap = ref<Record<string, any[] | null>>({});

watch(
  () =>
    rawColumns.value
      .map(
        (col, idx) =>
          `${col.key || col.dataIndex || idx}:${col.defaultSortOrder ?? ''}`,
      )
      .join('|'),
  () => {
    if (isDesignEditMode.value) {
      innerSortMap.value = seedDefaultSortMap(rawColumns.value);
    }
  },
);

const resolvedSortState = computed<{
  active: boolean;
  key: string;
  order: AntdSortOrder;
}>(() => {
  if (
    !('sortState' in rawProps.value) ||
    rawProps.value.sortState === undefined
  ) {
    return { active: false, key: '', order: null };
  }
  const resolved = resolveNestedProp(rawProps.value.sortState);
  if (!resolved || typeof resolved !== 'object') {
    return { active: true, key: '', order: null };
  }
  const state = resolved as TableSortState;
  const targetKey = String(state.columnKey || state.field || state.prop || '');
  const normalized = normalizeSortOrderValue(state.order);
  return {
    active: true,
    key: targetKey,
    order: normalized.order,
  };
});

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

    const parsedWidth = parseColumnWidth(col.width);
    if (parsedWidth !== undefined) {
      antdCol.width = parsedWidth;
    } else if (col.fixed === 'left' || col.fixed === 'right') {
      antdCol.width = isIndex ? 64 : slotName ? 150 : 140;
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
        if (typeof col.sorter === 'object' && col.sorter !== null) {
          antdCol.sorter = col.dataIndex
            ? {
                ...col.sorter,
                compare:
                  typeof (col.sorter as any).compare === 'function'
                    ? (col.sorter as any).compare
                    : createDefaultSorter(col.dataIndex),
              }
            : col.sorter;
        } else {
          antdCol.sorter = col.dataIndex
            ? createDefaultSorter(col.dataIndex)
            : true;
        }
      }
      const defSort = normalizeSortOrderValue(col.defaultSortOrder);
      if (defSort.order) {
        antdCol.defaultSortOrder = defSort.order;
      }
      if (col.sorter) {
        const colSort = normalizeSortOrderValue(col.sortOrder);
        if (colSort.controlled) {
          antdCol.sortOrder = colSort.order;
        } else if (resolvedSortState.value.active) {
          const matchesTopSort =
            Boolean(resolvedSortState.value.key) &&
            (resolvedSortState.value.key === key ||
              (col.dataIndex &&
                resolvedSortState.value.key === String(col.dataIndex)));
          antdCol.sortOrder = matchesTopSort
            ? resolvedSortState.value.order
            : null;
        } else {
          antdCol.sortOrder = innerSortMap.value[key] ?? null;
        }
      } else {
        const colSort = normalizeSortOrderValue(col.sortOrder);
        if (colSort.controlled) {
          antdCol.sortOrder = colSort.order;
        }
      }
      if (Array.isArray(col.filters) && col.filters.length > 0) {
        antdCol.filters = col.filters;
        antdCol.filterMultiple = col.filterMultiple !== false;
        antdCol.filterSearch = Boolean(col.filterSearch);
        if (col.filterMode === 'menu' || col.filterMode === 'tree') {
          antdCol.filterMode = col.filterMode;
        }
        antdCol.filteredValue =
          col.filteredValue === undefined
            ? (innerFilteredMap.value[key] ?? null)
            : (resolveNestedProp(col.filteredValue) as any[] | null);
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
          if (record === null || record === undefined) {
            return null;
          }
          if (index > 0) {
            return h(
              'div',
              { class: 'aigen-table-cell-slot-mirror' },
              '同第 1 行插槽',
            );
          }
          return h(
            TableCellScope,
            { record, rowIndex: index, text },
            {
              default: () =>
                h(
                  'div',
                  {
                    class: 'aigen-table-cell-slot',
                    'data-table-slot': slotName,
                  },
                  slotFn
                    ? slotFn({ column: col, index, record, text })
                    : undefined,
                ),
            },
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

function resolvePaginationObject(
  rawObj: Record<string, any>,
): Record<string, any> {
  const resolvedObj: Record<string, any> = {};
  for (const [key, value] of Object.entries(rawObj)) {
    resolvedObj[key] = resolveNestedProp(value);
  }
  return resolvedObj;
}

const resolvedPagination = computed<false | Record<string, any> | undefined>(
  () => {
    const rawPag = resolveNestedProp(rawProps.value.pagination);
    if (rawPag === false) {
      return false;
    }
    const resolvedRawPag =
      typeof rawPag === 'object' && rawPag !== null
        ? resolvePaginationObject(rawPag as Record<string, any>)
        : null;
    const cfg = rawProps.value.paginationConfig;
    if (!cfg || typeof cfg !== 'object') {
      return resolvedRawPag ?? undefined;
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

    if (resolvedRawPag) {
      return { ...resolvedCfg, ...resolvedRawPag };
    }
    return Object.keys(resolvedCfg).length > 0 ? resolvedCfg : undefined;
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

function hasTableSlot(name: string): boolean {
  const schemaSlot = props.componentSchema?.slots?.[name];
  if (isDesignEditMode.value) {
    return Boolean(slots[name] || schemaSlot);
  }
  if (slots[name]) {
    return true;
  }
  return Array.isArray(schemaSlot) && schemaSlot.length > 0;
}

const activeSimpleSlots = computed(() =>
  (['title', 'footer', 'emptyText', 'summary'] as const).filter((name) =>
    hasTableSlot(name),
  ),
);

const hasExpandedRowSlot = computed(() => hasTableSlot('expandedRowRender'));

const computedMinScrollX = computed(() => {
  if (!hasFixedColumn.value) return 0;
  let total = 0;
  for (const col of normalizedColumns.value ?? []) {
    const w = (col as Record<string, any>).width;
    if (typeof w === 'number' && Number.isFinite(w) && w > 0) {
      total += w;
    } else if (typeof w === 'string' && /^\d+(?:\.\d+)?px$/i.test(w.trim())) {
      total += Number.parseFloat(w);
    } else {
      total += 120;
    }
  }
  if (resolvedRowSelection.value) {
    const selWidth = Number(resolvedRowSelection.value.columnWidth);
    total += Number.isFinite(selWidth) && selWidth > 0 ? selWidth : 48;
  }
  if (hasExpandedRowSlot.value) {
    const expWidth = Number(rawProps.value.expandColumnWidth);
    total += Number.isFinite(expWidth) && expWidth > 0 ? expWidth : 48;
  }
  return Math.ceil(total);
});

const resolvedScroll = computed(() => {
  const rawScroll = rawProps.value.scroll;
  const scrollObj =
    rawScroll && typeof rawScroll === 'object' ? rawScroll : undefined;
  const x = scrollObj ? parseScrollAxis(scrollObj.x) : undefined;
  const y = scrollObj ? parseScrollAxis(scrollObj.y) : undefined;
  const next: Record<string, any> = {};

  if (x !== undefined) {
    next.x =
      hasFixedColumn.value &&
      typeof x === 'number' &&
      computedMinScrollX.value > x
        ? computedMinScrollX.value
        : x;
  } else if (hasFixedColumn.value) {
    next.x =
      computedMinScrollX.value > 0 ? computedMinScrollX.value : 'max-content';
  }

  if (y !== undefined) next.y = y;
  if (scrollObj?.scrollToFirstRowOnChange !== undefined) {
    next.scrollToFirstRowOnChange = Boolean(scrollObj.scrollToFirstRowOnChange);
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
    sortState: _sortState,
    tableLayout: rawTableLayout,
    ...rest
  } = rawProps.value;

  const parsedExpandedKeys = parseArrayValue<number | string>(expandedRowKeys);
  const effectiveTableLayout =
    rawTableLayout === 'auto' &&
    hasFixedColumn.value &&
    typeof resolvedScroll.value?.x === 'number'
      ? undefined
      : rawTableLayout || undefined;

  return {
    ...rest,
    ...(effectiveTableLayout ? { tableLayout: effectiveTableLayout } : {}),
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

function handleTableChange(
  pagination: any,
  filters: Record<string, any> | undefined,
  sorter: any,
  extra?: { action?: string; currentDataSource?: any[] },
) {
  if (extra?.action === 'sort') {
    const nextSort: Record<string, AntdSortOrder> = {};
    const list = Array.isArray(sorter) ? sorter : sorter ? [sorter] : [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const colKey = String(
        item.columnKey ??
          item.column?.key ??
          item.field ??
          item.column?.dataIndex ??
          '',
      );
      if (!colKey) continue;
      const norm = normalizeSortOrderValue(item.order);
      if (norm.order) {
        nextSort[colKey] = norm.order;
      }
    }
    innerSortMap.value = nextSort;
  }

  if (extra?.action === 'filter' && filters && typeof filters === 'object') {
    const nextFilters: Record<string, any[] | null> = {};
    for (const [k, v] of Object.entries(filters)) {
      nextFilters[k] = Array.isArray(v) && v.length > 0 ? v : null;
    }
    innerFilteredMap.value = nextFilters;
  }

  emit('change', pagination, filters, sorter, extra);
}

function clearSort() {
  innerSortMap.value = {};
}

function clearFilters(columnKeys?: string | string[]) {
  if (!columnKeys) {
    innerFilteredMap.value = {};
    return;
  }
  const keys = Array.isArray(columnKeys) ? columnKeys : [columnKeys];
  if (keys.length === 0) {
    innerFilteredMap.value = {};
    return;
  }
  const next = { ...innerFilteredMap.value };
  for (const key of keys) {
    delete next[key];
  }
  innerFilteredMap.value = next;
}

function clearSelection() {
  if (localSelectedRowKeys.value.length > 0) {
    localSelectedRowKeys.value = [];
  }
  emit('selectionChange', [], []);
}

function resetState() {
  clearSort();
  clearFilters();
  clearSelection();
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

defineExpose({
  clearFilter: clearFilters,
  clearFilters,
  clearSelection,
  clearSort,
  resetState,
});
</script>

<template>
  <div
    :data-aigen-id="rootAttrs['data-aigen-id']"
    :id="rootAttrs.id"
    class="aigen-antd-table-wrap"
    :class="[rootAttrs.class]"
    :style="[tableThemeVars, rootAttrs.style]"
  >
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
          <TableCellScope
            v-if="index === 0 && record !== null && record !== undefined"
            :record="record"
            :row-index="index"
            :text="undefined"
          >
            <div class="aigen-table-cell-slot">
              <slot
                name="expandedRowRender"
                :record="record"
                :index="index"
              ></slot>
            </div>
          </TableCellScope>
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

<style scoped>
.aigen-antd-table-wrap {
  width: 100%;
}

/* 固定列（left / right）在透明 token（如 colorFillAlter）底层叠加不透明 colorBgContainer，
 * 防止横向滚动/悬停/排序时相邻列文字穿透，并保留 ::after 边缘阴影（不在 td/th 上设置 overflow: hidden） */
:deep(.ant-table-cell-fix-left),
:deep(.ant-table-cell-fix-right) {
  background-color: var(--aigen-table-bg, #ffffff) !important;
  z-index: 3;
}

:deep(.ant-table-thead > tr > .ant-table-cell-fix-left),
:deep(.ant-table-thead > tr > .ant-table-cell-fix-right),
:deep(.ant-table-summary .ant-table-cell-fix-left),
:deep(.ant-table-summary .ant-table-cell-fix-right) {
  background-color: var(--aigen-table-bg, #ffffff) !important;
  background-image: linear-gradient(
    var(--aigen-table-bg-header, rgba(0, 0, 0, 0.02)),
    var(--aigen-table-bg-header, rgba(0, 0, 0, 0.02))
  ) !important;
  z-index: 4;
}

:deep(
  .ant-table-tbody
    > tr.ant-table-row
    > td.ant-table-column-sort.ant-table-cell-fix-left
),
:deep(
  .ant-table-tbody
    > tr.ant-table-row
    > td.ant-table-column-sort.ant-table-cell-fix-right
),
:deep(.ant-table-tbody > tr.ant-table-row:hover > .ant-table-cell-fix-left),
:deep(.ant-table-tbody > tr.ant-table-row:hover > .ant-table-cell-fix-right),
:deep(
  .ant-table-tbody
    > tr.ant-table-row
    > .ant-table-cell-row-hover.ant-table-cell-fix-left
),
:deep(
  .ant-table-tbody
    > tr.ant-table-row
    > .ant-table-cell-row-hover.ant-table-cell-fix-right
) {
  background-color: var(--aigen-table-bg, #ffffff) !important;
  background-image: linear-gradient(
    var(--aigen-table-bg-hover, rgba(0, 0, 0, 0.02)),
    var(--aigen-table-bg-hover, rgba(0, 0, 0, 0.02))
  ) !important;
}

:deep(.ant-table-tbody > tr.ant-table-row-selected > .ant-table-cell-fix-left),
:deep(
  .ant-table-tbody > tr.ant-table-row-selected > .ant-table-cell-fix-right
) {
  background-color: var(--aigen-table-bg, #ffffff) !important;
  background-image: linear-gradient(
    var(--aigen-table-bg-selected, #e6f4ff),
    var(--aigen-table-bg-selected, #e6f4ff)
  ) !important;
}

:deep(.ant-table-ping-right .ant-table-cell-fix-right-first::after) {
  box-shadow: inset -10px 0 8px -8px rgba(5, 5, 5, 0.08);
}

:deep(.ant-table-ping-left .ant-table-cell-fix-left-last::after) {
  box-shadow: inset 10px 0 8px -8px rgba(5, 5, 5, 0.08);
}

:deep(.ant-table-cell-fix-right .aigen-table-cell-slot.is-runtime),
:deep(.ant-table-cell-fix-left .aigen-table-cell-slot.is-runtime) {
  flex-wrap: nowrap;
  white-space: nowrap;
  max-width: 100%;
  overflow: hidden;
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
