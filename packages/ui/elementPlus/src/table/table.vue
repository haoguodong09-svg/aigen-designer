<script lang="ts" setup>
import type { ComponentSchema } from '@aigen-designer/types';

import type { PropType } from 'vue';

import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useAttrs,
  useSlots,
  watch,
} from 'vue';

import { PAGE_MANAGER_KEY } from '@aigen-designer/hooks';
import {
  createPropBindingScope,
  getValueByPath,
  isJSExpressionBinding,
  resolveBoundValue,
} from '@aigen-designer/utils';
import { ElPagination, ElRadio, ElTable, ElTableColumn } from 'element-plus';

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
  filterMode?: 'menu' | 'tree';
  filterMultiple?: boolean;
  filters?: TableFilterSchema[];
  filterSearch?: boolean;
  fixed?: '' | 'left' | 'right';
  key?: string;
  maxWidth?: number;
  minWidth?: number | string;
  resizable?: boolean;
  responsive?: string[];
  slotName?: string;
  sorter?: boolean;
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

type ElSortOrder = 'ascending' | 'descending' | null;
type CanonicalSortOrder = 'ascend' | 'descend' | null;

defineOptions({
  inheritAttrs: false,
  name: 'AigenElTable',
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
  (e: 'rowClick', ...args: any[]): void;
  (e: 'selectionChange', ...args: any[]): void;
  (e: 'sortChange', ...args: any[]): void;
}>();

const attrs = useAttrs();
const rootAttrs = computed(() => pickRootAttrs(attrs));
const slots = useSlots();
const pageManager = inject(PAGE_MANAGER_KEY, null);
const wrapRef = ref<HTMLElement | null>(null);
const elTableRef = ref<InstanceType<typeof ElTable> | null>(null);

const isDesignEditMode = computed(
  () =>
    Boolean(pageManager?.isDesignMode.value) &&
    !pageManager?.isInteractiveMode?.value,
);

const rawProps = computed<Record<string, any>>(
  () => props.componentSchema?.props ?? {},
);

function resolveNestedProp(val: unknown): unknown {
  if (!isJSExpressionBinding(val)) {
    return val;
  }
  return resolveBoundValue(
    val,
    createPropBindingScope({
      forms: pageManager?.forms.value ?? {},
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

function parseDimension(val: unknown): number | string | undefined {
  const resolved = resolveNestedProp(val);
  if (resolved === undefined || resolved === null || resolved === '') {
    return undefined;
  }
  if (typeof resolved === 'number' && Number.isFinite(resolved)) {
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

function toElSortOrder(val: unknown): ElSortOrder {
  if (val === 'ascend' || val === 'ascending') return 'ascending';
  if (val === 'descend' || val === 'descending') return 'descending';
  return null;
}

function toCanonicalSortOrder(val: unknown): CanonicalSortOrder {
  if (val === 'ascend' || val === 'ascending') return 'ascend';
  if (val === 'descend' || val === 'descending') return 'descend';
  return null;
}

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

const rawColumns = computed<TableColumnSchema[]>(() => {
  const cols = rawProps.value.columns;
  return Array.isArray(cols) ? cols : [];
});

const hasCustomSlotColumn = computed(() =>
  rawColumns.value.some((col) => Boolean(col.slotName)),
);

const normalizedColumns = computed(() => {
  return rawColumns.value.map((col, idx) => {
    const key = String(col.key || col.dataIndex || `col_${idx + 1}`);
    const slotName = col.customSlot ? col.slotName || `cell_${key}` : '';
    const isIndex = col.columnType === 'index';
    const fixed =
      col.fixed === 'left' || col.fixed === 'right' ? col.fixed : undefined;

    let width = parseDimension(col.width);
    const minWidth = parseDimension(col.minWidth);
    // 固定列缺省宽度时自动赋予安全数值宽度，防止多固定列/横向滚动时 sticky 偏移碰撞重叠
    if (fixed && width === undefined) {
      width = isIndex ? 64 : slotName ? 150 : 140;
    }

    const rawFilters =
      !isIndex && Array.isArray(col.filters) && col.filters.length > 0
        ? col.filters
        : undefined;
    const filterValueMap = new Map<string, boolean | number | string>();
    const filters = rawFilters?.map((item) => {
      const strVal = String(item.value);
      filterValueMap.set(strVal, item.value);
      return {
        text: String(item.text),
        value: strVal,
      };
    });

    const dataIndex = isIndex ? '' : col.dataIndex || '';
    const prop = dataIndex || key;

    return {
      align: col.align || (isIndex ? 'center' : 'left'),
      className: col.className,
      columnKey: key,
      dataIndex,
      defaultSortOrder: toElSortOrder(resolveNestedProp(col.defaultSortOrder)),
      filterMethod:
        rawFilters && dataIndex
          ? (value: string, row: Record<string, any>) => {
              const cellVal = getValueByPath(row, dataIndex);
              return cellVal === value || String(cellVal ?? '') === value;
            }
          : undefined,
      filterMultiple: col.filterMultiple !== false,
      filters,
      filterValueMap,
      fixed,
      isIndex,
      key,
      minWidth,
      prop,
      raw: col,
      resizable: col.resizable !== false,
      showOverflowTooltip: Boolean(col.ellipsis),
      slotName,
      sortable: !isIndex && Boolean(col.sorter),
      sortMethod:
        !isIndex && col.sorter && dataIndex
          ? createDefaultSorter(dataIndex)
          : undefined,
      sortOrderRaw: resolveNestedProp(col.sortOrder),
      title: col.title ?? '',
      width,
    };
  });
});

const hasFixedColumn = computed(
  () =>
    normalizedColumns.value.some((col) => Boolean(col.fixed)) ||
    rawProps.value.rowSelectionConfig?.fixed === 'left' ||
    Boolean(rawProps.value.expandFixed),
);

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

const localCurrentPage = ref(1);
const localPageSize = ref(10);

function resolvePaginationObject(
  cfg: Record<string, any>,
): Record<string, any> {
  const resolved: Record<string, any> = {};
  const current = resolveNestedProp(cfg.current);
  const pageSize = resolveNestedProp(cfg.pageSize);
  const total = resolveNestedProp(cfg.total);
  if (typeof current === 'number' && Number.isFinite(current)) {
    resolved.current = current;
  }
  if (typeof pageSize === 'number' && Number.isFinite(pageSize)) {
    resolved.pageSize = pageSize;
  }
  if (typeof total === 'number' && Number.isFinite(total)) {
    resolved.total = total;
  }
  const size = resolveNestedProp(cfg.size);
  if (size) {
    resolved.size = size;
  }
  const position = resolveNestedProp(cfg.position);
  if (position) {
    resolved.position = Array.isArray(position) ? position[0] : position;
  }
  if (cfg.showSizeChanger !== undefined) {
    resolved.showSizeChanger = Boolean(resolveNestedProp(cfg.showSizeChanger));
  }
  if (cfg.showQuickJumper !== undefined) {
    resolved.showQuickJumper = Boolean(resolveNestedProp(cfg.showQuickJumper));
  }
  if (cfg.simple !== undefined) {
    resolved.simple = Boolean(resolveNestedProp(cfg.simple));
  }
  if (cfg.hideOnSinglePage !== undefined) {
    resolved.hideOnSinglePage = Boolean(
      resolveNestedProp(cfg.hideOnSinglePage),
    );
  }
  return resolved;
}

const resolvedPagination = computed<false | Record<string, any>>(() => {
  const rawPag = resolveNestedProp(rawProps.value.pagination);
  if (rawPag === false) {
    return false;
  }
  const cfg = rawProps.value.paginationConfig;
  const resolvedCfg =
    cfg && typeof cfg === 'object' ? resolvePaginationObject(cfg) : {};
  if (typeof rawPag === 'object' && rawPag !== null) {
    return {
      ...resolvedCfg,
      ...(rawPag as Record<string, any>),
      ...resolvePaginationObject(rawPag as Record<string, any>),
    };
  }
  return resolvedCfg;
});

watch(
  () => resolvedPagination.value,
  (pag) => {
    if (!pag || typeof pag !== 'object') return;
    if (typeof pag.current === 'number' && pag.current >= 1) {
      localCurrentPage.value = pag.current;
    }
    if (typeof pag.pageSize === 'number' && pag.pageSize >= 1) {
      localPageSize.value = pag.pageSize;
    }
  },
  { immediate: true },
);

const effectivePagination = computed(() => {
  const pag = resolvedPagination.value;
  if (pag === false) return null;
  const current =
    typeof pag.current === 'number' ? pag.current : localCurrentPage.value;
  const pageSize =
    typeof pag.pageSize === 'number' ? pag.pageSize : localPageSize.value;
  const hasExplicitTotal =
    typeof pag.total === 'number' && Number.isFinite(pag.total);
  const total = hasExplicitTotal
    ? pag.total
    : normalizedDataSource.value.length;
  const size: 'default' | 'large' | 'small' =
    pag.size === 'small' ? 'small' : pag.size === 'large' ? 'large' : 'default';
  return {
    current,
    hasExplicitTotal,
    hideOnSinglePage: Boolean(pag.hideOnSinglePage),
    pageSize,
    position: String(pag.position || 'bottomRight'),
    showQuickJumper: Boolean(pag.showQuickJumper),
    showSizeChanger: Boolean(pag.showSizeChanger),
    simple: Boolean(pag.simple),
    size,
    total,
  };
});

const paginationLayout = computed(() => {
  const pag = effectivePagination.value;
  if (!pag) return '';
  if (pag.simple) return 'prev, pager, next';
  const parts = ['prev', 'pager', 'next'];
  if (pag.showSizeChanger) parts.push('sizes');
  if (pag.showQuickJumper) parts.push('jumper');
  return parts.join(', ');
});

const paginationAlignClass = computed(() => {
  const pos = effectivePagination.value?.position || 'bottomRight';
  if (pos.endsWith('Left')) return 'is-left';
  if (pos.endsWith('Center')) return 'is-center';
  return 'is-right';
});

const isTopPagination = computed(() =>
  Boolean(effectivePagination.value?.position?.startsWith('top')),
);

const displayDataSource = computed<Record<string, any>[]>(() => {
  const rows = effectiveDataSource.value;
  const pag = effectivePagination.value;
  if (!pag || isDesignEditMode.value) return rows;
  // 若数据源本身长度大于每页条数，执行前端切片分页；服务端按页返回时保留原数组
  if (rows.length > pag.pageSize) {
    const start = (Math.max(1, pag.current) - 1) * pag.pageSize;
    return rows.slice(start, start + pag.pageSize);
  }
  return rows;
});

let warnedEmptyWithTotal = false;
watch(
  () => [
    isDesignEditMode.value,
    normalizedDataSource.value.length,
    effectivePagination.value?.total ?? 0,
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

// ==================== 行选择 ====================
const rowKeyName = computed(() => String(rawProps.value.rowKey || 'id'));

function getRowKeyValue(
  row: Record<string, any>,
  index: number,
): number | string {
  const key = rowKeyName.value;
  const val = getValueByPath(row, key);
  return val !== undefined && val !== null ? (val as number | string) : index;
}

const selectionConfig = computed(() => {
  const rawSelection = rawProps.value.rowSelection;
  if (!rawProps.value.rowSelectionEnabled && !rawSelection) {
    return null;
  }
  const cfg = rawProps.value.rowSelectionConfig ?? {};
  const merged =
    typeof rawSelection === 'object' && rawSelection !== null
      ? { ...cfg, ...rawSelection }
      : cfg;
  const width = parseDimension(merged.columnWidth) ?? 48;
  return {
    columnTitle: merged.columnTitle as string | undefined,
    fixed:
      merged.fixed === 'left' || merged.fixed === true
        ? ('left' as const)
        : undefined,
    hideSelectAll: Boolean(merged.hideSelectAll),
    preserveSelectedRowKeys: Boolean(merged.preserveSelectedRowKeys),
    selectedRowKeys: parseArrayValue<number | string>(merged.selectedRowKeys),
    type: (merged.type || 'checkbox') as 'checkbox' | 'radio',
    width,
  };
});

const localSelectedRowKeys = ref<(number | string)[]>([]);
const effectiveSelectedRowKeys = computed(
  () => selectionConfig.value?.selectedRowKeys ?? localSelectedRowKeys.value,
);
let syncingSelection = false;

function getRowIndexInData(
  row: Record<string, any>,
  fallbackIndex: number,
): number {
  const idx = displayDataSource.value.indexOf(row);
  return idx === -1 ? fallbackIndex : idx;
}

function syncTableRowSelection(keys: (number | string)[]) {
  const table = elTableRef.value;
  if (!table || selectionConfig.value?.type !== 'checkbox') return;
  syncingSelection = true;
  try {
    table.clearSelection();
    const keySet = new Set(keys);
    displayDataSource.value.forEach((row, index) => {
      if (keySet.has(getRowKeyValue(row, index))) {
        table.toggleRowSelection(row, true);
      }
    });
  } finally {
    syncingSelection = false;
  }
}

watch(
  [() => selectionConfig.value?.selectedRowKeys, elTableRef, displayDataSource],
  ([keys, table]) => {
    if (!keys) return;
    localSelectedRowKeys.value = [...keys];
    if (!table) return;
    nextTick(() => syncTableRowSelection(keys));
  },
  { flush: 'post', immediate: true },
);

function handleSelectionChange(rows: Record<string, any>[]) {
  if (syncingSelection) return;
  const keys = rows.map((row, idx) =>
    getRowKeyValue(row, getRowIndexInData(row, idx)),
  );
  if (!selectionConfig.value?.selectedRowKeys) {
    localSelectedRowKeys.value = keys;
  }
  emit('selectionChange', keys, rows);
}

function handleRadioSelect(row: Record<string, any>, index: number) {
  const key = getRowKeyValue(row, getRowIndexInData(row, index));
  if (!selectionConfig.value?.selectedRowKeys) {
    localSelectedRowKeys.value = [key];
  }
  emit('selectionChange', [key], [row]);
}

// ==================== 排序与筛选受控桥接 ====================
const innerSortState = ref<null | { order: ElSortOrder; prop: string }>(null);
const currentFilters = ref<Record<string, any[]>>({});
let syncingSort = false;
let hasInitializedSort = false;

const defaultSortProp = computed(() => {
  const col = normalizedColumns.value.find((item) => item.defaultSortOrder);
  if (!col || !col.defaultSortOrder) return undefined;
  return { order: col.defaultSortOrder, prop: col.prop };
});

type ControlledSortSpec =
  | { kind: 'clear' }
  | { kind: 'sort'; order: 'ascending' | 'descending'; prop: string }
  | { kind: 'uncontrolled' };

const controlledSortSpec = computed<ControlledSortSpec>(() => {
  if ('sortState' in rawProps.value) {
    const resolved = resolveNestedProp(rawProps.value.sortState);
    if (resolved === null || resolved === false) {
      return { kind: 'clear' };
    }
    if (resolved && typeof resolved === 'object') {
      const stateObj = resolved as Record<string, any>;
      const prop = String(
        stateObj.prop || stateObj.field || stateObj.columnKey || '',
      );
      const rawOrder = stateObj.order ?? stateObj.sortOrder;
      if (rawOrder === null || rawOrder === false || rawOrder === '') {
        return { kind: 'clear' };
      }
      const elOrder = toElSortOrder(rawOrder);
      if (prop && elOrder) {
        return { kind: 'sort', order: elOrder, prop };
      }
    }
  }

  let sawExplicitClear = false;
  for (const col of normalizedColumns.value) {
    const rawOrder = col.sortOrderRaw;
    if (rawOrder === null || rawOrder === false) {
      sawExplicitClear = true;
      continue;
    }
    const elOrder = toElSortOrder(rawOrder);
    if (elOrder) {
      return { kind: 'sort', order: elOrder, prop: col.prop };
    }
  }
  if (sawExplicitClear) {
    return { kind: 'clear' };
  }
  return { kind: 'uncontrolled' };
});

function runSilentSortSync(fn: () => void) {
  syncingSort = true;
  try {
    fn();
  } finally {
    syncingSort = false;
  }
}

watch(
  [controlledSortSpec, elTableRef],
  ([spec, table]) => {
    if (!table) return;
    if (spec.kind === 'sort') {
      const sameTarget =
        innerSortState.value?.prop === spec.prop &&
        innerSortState.value?.order === spec.order &&
        hasInitializedSort;
      if (sameTarget) return;
      innerSortState.value = { order: spec.order, prop: spec.prop };
      hasInitializedSort = true;
      nextTick(() => {
        runSilentSortSync(() => {
          elTableRef.value?.sort(spec.prop, spec.order);
        });
      });
    } else if (spec.kind === 'clear') {
      const needsClear =
        innerSortState.value !== null ||
        Boolean(defaultSortProp.value) ||
        hasInitializedSort;
      if (!needsClear) return;
      innerSortState.value = null;
      hasInitializedSort = true;
      nextTick(() => {
        runSilentSortSync(() => {
          elTableRef.value?.clearSort();
        });
      });
    }
  },
  { flush: 'post', immediate: true },
);

const currentPaginationPayload = computed(() => {
  const pag = effectivePagination.value;
  if (!pag) return {};
  return {
    current: pag.current,
    pageSize: pag.pageSize,
    total: pag.total,
  };
});

function buildCurrentSorterPayload() {
  if (!innerSortState.value || !innerSortState.value.order) {
    return {};
  }
  return {
    columnKey: innerSortState.value.prop,
    field: innerSortState.value.prop,
    order: toCanonicalSortOrder(innerSortState.value.order),
    prop: innerSortState.value.prop,
  };
}

function handleSortChange(payload: {
  column: any;
  order: ElSortOrder;
  prop: string;
}) {
  if (syncingSort) return;
  const elOrder = toElSortOrder(payload?.order);
  innerSortState.value =
    elOrder && payload?.prop ? { order: elOrder, prop: payload.prop } : null;
  hasInitializedSort = true;
  const canonicalOrder = toCanonicalSortOrder(elOrder);
  const sorter = {
    column: payload?.column,
    columnKey: payload?.column?.columnKey || payload?.prop,
    field: payload?.prop,
    order: canonicalOrder,
    prop: payload?.prop,
  };
  emit('sortChange', { ...payload, field: payload?.prop, order: elOrder });
  emit('change', currentPaginationPayload.value, currentFilters.value, sorter, {
    action: 'sort',
  });
}

function handleFilterChange(filters: Record<string, any[]>) {
  const restored: Record<string, any[]> = {};
  for (const [colKey, values] of Object.entries(filters ?? {})) {
    const col = normalizedColumns.value.find(
      (item) => item.columnKey === colKey || item.prop === colKey,
    );
    restored[colKey] = Array.isArray(values)
      ? values.map((v) => {
          const strKey = String(v);
          return col?.filterValueMap.has(strKey)
            ? col.filterValueMap.get(strKey)
            : v;
        })
      : [];
  }
  currentFilters.value = { ...currentFilters.value, ...restored };
  emit(
    'change',
    currentPaginationPayload.value,
    currentFilters.value,
    buildCurrentSorterPayload(),
    { action: 'filter' },
  );
}

function handlePageChange(page: number) {
  localCurrentPage.value = page;
  emit(
    'change',
    { ...currentPaginationPayload.value, current: page },
    currentFilters.value,
    buildCurrentSorterPayload(),
    { action: 'paginate' },
  );
}

function handlePageSizeChange(size: number) {
  localPageSize.value = size;
  localCurrentPage.value = 1;
  emit(
    'change',
    { ...currentPaginationPayload.value, current: 1, pageSize: size },
    currentFilters.value,
    buildCurrentSorterPayload(),
    { action: 'paginate' },
  );
}

function handleRowClick(row: Record<string, any>, column: any, event: Event) {
  if (!isDesignEditMode.value) {
    const index = displayDataSource.value.indexOf(row);
    emit('rowClick', row, index, event, column);
  }
}

function handleExpandChange(
  row: Record<string, any>,
  expandedRows: boolean | Record<string, any>[],
) {
  const expanded = Array.isArray(expandedRows)
    ? expandedRows.includes(row)
    : Boolean(expandedRows);
  emit('expand', expanded, row);
  if (Array.isArray(expandedRows)) {
    const keys = expandedRows.map((item, idx) =>
      getRowKeyValue(item, getRowIndexInData(item, idx)),
    );
    emit('expandedRowsChange', keys);
  }
}

// ==================== 滚动 / 尺寸 / 插槽 ====================
const resolvedScroll = computed(() => {
  const rawScroll = rawProps.value.scroll;
  if (!rawScroll || typeof rawScroll !== 'object') {
    return undefined;
  }
  const x = parseDimension(rawScroll.x);
  const y = parseDimension(rawScroll.y);
  const next: Record<string, any> = {};
  if (x !== undefined) next.x = x;
  if (y !== undefined) next.y = y;
  return Object.keys(next).length > 0 ? next : undefined;
});

const resolvedSize = computed<'default' | 'large' | 'small'>(() => {
  const raw = rawProps.value.size;
  if (raw === 'large' || raw === 'small' || raw === 'default') return raw;
  if (raw === 'middle') return 'default';
  return 'default';
});

const resolvedTableLayout = computed<'auto' | 'fixed'>(() => {
  if (rawProps.value.tableLayout === 'auto' && !hasFixedColumn.value) {
    return 'auto';
  }
  return 'fixed';
});

const resolvedExpandRowKeys = computed(() => {
  const parsed = parseArrayValue<number | string>(
    rawProps.value.expandedRowKeys,
  );
  return parsed ? parsed.map(String) : undefined;
});

const resolvedTreeProps = computed(() => ({
  children: String(rawProps.value.childrenColumnName || 'children'),
}));

function hasTableSlot(name: string): boolean {
  const schemaSlot = props.componentSchema?.slots?.[name];
  if (Array.isArray(schemaSlot)) {
    return isDesignEditMode.value ? true : schemaSlot.length > 0;
  }
  return Boolean(slots[name]);
}

const hasTitleSlot = computed(() => hasTableSlot('title'));
const hasFooterSlot = computed(() => hasTableSlot('footer'));
const hasEmptySlot = computed(() => hasTableSlot('emptyText'));
const hasExpandedRowSlot = computed(() => hasTableSlot('expandedRowRender'));

// ==================== 暴露统一命令 API（与 Antd 同步） ====================
function clearSort() {
  innerSortState.value = null;
  elTableRef.value?.clearSort();
}

function clearFilters(columnKeys?: string | string[]) {
  currentFilters.value = {};
  elTableRef.value?.clearFilter(columnKeys as any);
}

function clearSelection() {
  localSelectedRowKeys.value = [];
  elTableRef.value?.clearSelection();
}

function resetState() {
  clearSort();
  clearFilters();
  clearSelection();
}

function sort(
  prop: string,
  order: '' | 'ascend' | 'ascending' | 'descend' | 'descending' | false | null,
) {
  const elOrder = toElSortOrder(order);
  if (!prop || !elOrder) {
    clearSort();
    return;
  }
  innerSortState.value = { order: elOrder, prop };
  elTableRef.value?.sort(prop, elOrder);
}

function doLayout() {
  elTableRef.value?.doLayout();
}

// 监听容器宽度变化（例如右侧 AI 抽屉展开/收起），及时重算固定列布局
let resizeObserver: null | ResizeObserver = null;
let lastObservedWidth = -1;

onMounted(() => {
  if (typeof ResizeObserver !== 'undefined' && wrapRef.value) {
    resizeObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect?.width ?? -1;
      if (width > 0 && width !== lastObservedWidth) {
        lastObservedWidth = width;
        elTableRef.value?.doLayout();
      }
    });
    resizeObserver.observe(wrapRef.value);
  }
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
});

defineExpose({
  clearFilter: clearFilters,
  clearFilters,
  clearSelection,
  clearSort,
  doLayout,
  resetState,
  sort,
});
</script>

<template>
  <div
    ref="wrapRef"
    :data-aigen-id="rootAttrs['data-aigen-id']"
    :id="rootAttrs.id"
    class="aigen-el-table-wrap"
    :class="[rootAttrs.class]"
    :style="rootAttrs.style"
  >
    <div
      v-if="hasTitleSlot"
      class="aigen-table-extra-slot aigen-el-table-title"
      :class="{ 'is-runtime': !isDesignEditMode }"
    >
      <slot name="title"></slot>
    </div>

    <div
      v-if="effectivePagination && isTopPagination"
      class="aigen-el-table-pagination is-top"
      :class="paginationAlignClass"
    >
      <ElPagination
        :current-page="effectivePagination.current"
        :hide-on-single-page="effectivePagination.hideOnSinglePage"
        :layout="paginationLayout"
        :page-size="effectivePagination.pageSize"
        :size="effectivePagination.size"
        :total="effectivePagination.total"
        @current-change="handlePageChange"
        @size-change="handlePageSizeChange"
      />
    </div>

    <ElTable
      ref="elTableRef"
      :border="Boolean(rawProps.bordered)"
      :data="displayDataSource"
      :default-expand-all="Boolean(rawProps.defaultExpandAllRows)"
      :default-sort="defaultSortProp"
      :empty-text="rawProps.emptyText || '暂无数据'"
      :expand-row-keys="resolvedExpandRowKeys"
      :indent="
        typeof rawProps.indentSize === 'number' ? rawProps.indentSize : 16
      "
      :max-height="resolvedScroll?.y"
      :row-class-name="rawProps.rowClassName"
      :row-key="rowKeyName"
      :show-header="rawProps.showHeader !== false"
      :size="resolvedSize"
      :stripe="Boolean(rawProps.stripe)"
      :table-layout="resolvedTableLayout"
      :tree-props="resolvedTreeProps"
      style="width: 100%"
      @expand-change="handleExpandChange"
      @filter-change="handleFilterChange"
      @row-click="handleRowClick"
      @selection-change="handleSelectionChange"
      @sort-change="handleSortChange"
    >
      <template v-if="hasEmptySlot" #empty>
        <div
          class="aigen-table-extra-slot"
          :class="{ 'is-runtime': !isDesignEditMode }"
        >
          <slot name="emptyText"></slot>
        </div>
      </template>

      <ElTableColumn
        v-if="hasExpandedRowSlot"
        :fixed="rawProps.expandFixed || undefined"
        :width="rawProps.expandColumnWidth || 48"
        type="expand"
      >
        <template #default="{ row, $index }">
          <template v-if="$index >= 0 && row != null">
            <template v-if="isDesignEditMode">
              <TableCellScope
                v-if="$index === 0"
                :record="row"
                :row-index="$index"
                :text="undefined"
              >
                <div class="aigen-table-cell-slot">
                  <slot
                    name="expandedRowRender"
                    :record="row"
                    :index="$index"
                  ></slot>
                </div>
              </TableCellScope>
              <div v-else class="aigen-table-cell-slot-mirror">
                同第 1 行展开插槽
              </div>
            </template>
            <TableCellScope
              v-else
              :record="row"
              :row-index="$index"
              :text="undefined"
            >
              <div class="aigen-table-cell-slot is-runtime">
                <slot
                  name="expandedRowRender"
                  :record="row"
                  :index="$index"
                ></slot>
              </div>
            </TableCellScope>
          </template>
        </template>
      </ElTableColumn>

      <ElTableColumn
        v-if="selectionConfig && selectionConfig.type === 'checkbox'"
        :fixed="selectionConfig.fixed"
        :label="selectionConfig.columnTitle"
        :reserve-selection="selectionConfig.preserveSelectedRowKeys"
        :width="selectionConfig.width"
        align="center"
        type="selection"
      />

      <ElTableColumn
        v-else-if="selectionConfig && selectionConfig.type === 'radio'"
        :fixed="selectionConfig.fixed"
        :label="selectionConfig.columnTitle || ''"
        :width="selectionConfig.width"
        align="center"
      >
        <template #default="{ row, $index }">
          <ElRadio
            v-if="$index >= 0"
            :model-value="effectiveSelectedRowKeys[0]"
            :value="getRowKeyValue(row, $index)"
            @change="() => handleRadioSelect(row, $index)"
          >
            <span></span>
          </ElRadio>
        </template>
      </ElTableColumn>

      <ElTableColumn
        v-for="col in normalizedColumns"
        :key="col.key"
        :align="col.align"
        :class-name="col.className"
        :column-key="col.columnKey"
        :filter-method="col.filterMethod"
        :filter-multiple="col.filterMultiple"
        :filters="col.filters"
        :fixed="col.fixed"
        :label="col.title"
        :min-width="col.minWidth"
        :prop="col.prop"
        :resizable="col.resizable"
        :show-overflow-tooltip="col.showOverflowTooltip"
        :sort-method="col.sortMethod"
        :sortable="col.sortable"
        :width="col.width"
      >
        <template v-if="col.isIndex" #default="{ $index }">
          <template v-if="$index >= 0">{{ $index + 1 }}</template>
        </template>
        <template v-else-if="col.slotName" #default="{ row, $index }">
          <template v-if="$index >= 0 && row != null">
            <template v-if="isDesignEditMode">
              <div v-if="$index > 0" class="aigen-table-cell-slot-mirror">
                同第 1 行插槽
              </div>
              <TableCellScope
                v-else
                :record="row"
                :row-index="$index"
                :text="
                  col.dataIndex ? getValueByPath(row, col.dataIndex) : undefined
                "
              >
                <div
                  class="aigen-table-cell-slot"
                  :data-table-slot="col.slotName"
                >
                  <slot
                    :name="col.slotName"
                    :column="col.raw"
                    :index="$index"
                    :record="row"
                    :text="
                      col.dataIndex
                        ? getValueByPath(row, col.dataIndex)
                        : undefined
                    "
                  ></slot>
                </div>
              </TableCellScope>
            </template>
            <TableCellScope
              v-else
              :record="row"
              :row-index="$index"
              :text="
                col.dataIndex ? getValueByPath(row, col.dataIndex) : undefined
              "
            >
              <div class="aigen-table-cell-slot is-runtime">
                <slot
                  :name="col.slotName"
                  :column="col.raw"
                  :index="$index"
                  :record="row"
                  :text="
                    col.dataIndex
                      ? getValueByPath(row, col.dataIndex)
                      : undefined
                  "
                ></slot>
              </div>
            </TableCellScope>
          </template>
        </template>
      </ElTableColumn>
    </ElTable>

    <div
      v-if="hasFooterSlot"
      class="aigen-table-extra-slot aigen-el-table-footer"
      :class="{ 'is-runtime': !isDesignEditMode }"
    >
      <slot name="footer"></slot>
    </div>

    <div
      v-if="effectivePagination && !isTopPagination"
      class="aigen-el-table-pagination is-bottom"
      :class="paginationAlignClass"
    >
      <ElPagination
        :current-page="effectivePagination.current"
        :hide-on-single-page="effectivePagination.hideOnSinglePage"
        :layout="paginationLayout"
        :page-size="effectivePagination.pageSize"
        :size="effectivePagination.size"
        :total="effectivePagination.total"
        @current-change="handlePageChange"
        @size-change="handlePageSizeChange"
      />
    </div>
  </div>
</template>

<style scoped>
.aigen-el-table-wrap {
  width: 100%;
  max-width: 100%;
  min-width: 0;
}

.aigen-el-table-title {
  margin-bottom: 8px;
}

.aigen-el-table-footer {
  margin-top: 8px;
}

.aigen-el-table-pagination {
  display: flex;
  width: 100%;
}

.aigen-el-table-pagination.is-top {
  margin-bottom: 12px;
}

.aigen-el-table-pagination.is-bottom {
  margin-top: 12px;
}

.aigen-el-table-pagination.is-left {
  justify-content: flex-start;
}

.aigen-el-table-pagination.is-center {
  justify-content: center;
}

.aigen-el-table-pagination.is-right {
  justify-content: flex-end;
}

/* 固定列（left / right）强制使用 Element Plus 主题不透明色值并提升层级，
   避免 background: inherit 导致横向滚动时相邻列文字穿透；禁止在 td/th 自身设 overflow: hidden 以保留 ::before 边缘阴影 */
:deep(.el-table__body-wrapper tr td.el-table-fixed-column--left),
:deep(.el-table__body-wrapper tr td.el-table-fixed-column--right),
:deep(.el-table__footer-wrapper tr td.el-table-fixed-column--left),
:deep(.el-table__footer-wrapper tr td.el-table-fixed-column--right) {
  background-color: var(
    --el-table-tr-bg-color,
    var(--el-bg-color, #ffffff)
  ) !important;
  z-index: 3 !important;
}

:deep(.el-table__header-wrapper tr th.el-table-fixed-column--left),
:deep(.el-table__header-wrapper tr th.el-table-fixed-column--right) {
  background-color: var(
    --el-table-header-bg-color,
    var(--el-bg-color, #ffffff)
  ) !important;
  z-index: 4 !important;
}

:deep(
  .el-table__body-wrapper
    tr.el-table__row--striped
    td.el-table-fixed-column--left
),
:deep(
  .el-table__body-wrapper
    tr.el-table__row--striped
    td.el-table-fixed-column--right
) {
  background-color: var(--el-fill-color-lighter, #fafafa) !important;
}

:deep(.el-table__body-wrapper tr.hover-row > td.el-table-fixed-column--left),
:deep(.el-table__body-wrapper tr.hover-row > td.el-table-fixed-column--right),
:deep(.el-table__body-wrapper tr:hover > td.el-table-fixed-column--left),
:deep(.el-table__body-wrapper tr:hover > td.el-table-fixed-column--right) {
  background-color: var(--el-table-row-hover-bg-color, #f5f7fa) !important;
}

:deep(.el-table__body-wrapper tr.current-row > td.el-table-fixed-column--left),
:deep(
  .el-table__body-wrapper tr.current-row > td.el-table-fixed-column--right
) {
  background-color: var(--el-table-current-row-bg-color, #ecf5ff) !important;
}

:deep(.el-table-fixed-column--left .aigen-table-cell-slot.is-runtime),
:deep(.el-table-fixed-column--right .aigen-table-cell-slot.is-runtime) {
  flex-wrap: nowrap;
  white-space: nowrap;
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
    color-mix(in oklch, var(--aigen-primary, #409eff) 35%, transparent);
  border-radius: 4px;
  background: color-mix(
    in oklch,
    var(--aigen-primary, #409eff) 3%,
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
