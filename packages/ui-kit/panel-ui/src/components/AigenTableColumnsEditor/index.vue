<script lang="ts" setup>
import { computed, inject, ref, watch } from 'vue';
import { VueDraggable } from 'vue-draggable-plus';

import { AigenIcon } from '@aigen-designer/base-ui';
import { DESIGNER_CONTEXT_KEY } from '@aigen-designer/hooks';
import { deepClone, getUUID } from '@aigen-designer/utils';

import StyleSelect from '../../rightSidebars/style/modules/StyleSelect.vue';

export interface TableFilterItem {
  text: string;
  value: boolean | number | string;
}

export interface TableColumnItem {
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
  filters?: TableFilterItem[];
  filterSearch?: boolean;
  fixed?: '' | 'left' | 'right';
  key: string;
  maxWidth?: number;
  minWidth?: number;
  resizable?: boolean;
  responsive?: string[];
  slotName?: string;
  sorter?: boolean;
  sortOrder?: '' | 'ascend' | 'descend';
  title: string;
  width?: number | string;
}

const props = withDefaults(
  defineProps<{
    modelValue?: TableColumnItem[];
  }>(),
  {
    modelValue: () => [],
  },
);

const emit = defineEmits<{
  (e: 'update:modelValue', value: TableColumnItem[]): void;
}>();

const designer = inject(DESIGNER_CONTEXT_KEY, null);
const expandedKey = ref<null | string>(null);
const filterDraftMap = ref<Record<string, string>>({});
const filterErrorMap = ref<Record<string, string>>({});

const columnTypeOptions = [
  { label: '普通列', value: 'normal' },
  { label: '序号列', value: 'index' },
];

const alignOptions = [
  { label: '左对齐', value: 'left' },
  { label: '居中', value: 'center' },
  { label: '右对齐', value: 'right' },
];

const fixedOptions = [
  { label: '不固定', value: '' },
  { label: '固定左侧', value: 'left' },
  { label: '固定右侧', value: 'right' },
];

const sortOrderOptions = [
  { label: '无', value: '' },
  { label: '升序 (ascend)', value: 'ascend' },
  { label: '降序 (descend)', value: 'descend' },
];

const filterModeOptions = [
  { label: '菜单 (menu)', value: 'menu' },
  { label: '树形 (tree)', value: 'tree' },
];

const filterPlaceholder = '[{"text":"启用","value":1}]';

function normalizeColumns(items: TableColumnItem[]): TableColumnItem[] {
  const list = items ?? [];
  if (list.every((item) => Boolean(item?.key))) {
    return list;
  }
  return list.map((item, idx) => ({
    ...item,
    key: String(item.key || item.dataIndex || `col_${idx + 1}`),
  }));
}

watch(
  () => designer?.state.selectedNode?.id,
  () => {
    expandedKey.value = null;
    filterDraftMap.value = {};
    filterErrorMap.value = {};
  },
);

const columnList = computed<TableColumnItem[]>({
  get: () => normalizeColumns(props.modelValue),
  set: (next) => {
    emit('update:modelValue', deepClone(next));
  },
});

/**
 * 同步当前选中表格节点的具名插槽集合（确保 slots 与列自定义插槽开关一致）
 */
function syncNodeSlot(slotName: string, enabled: boolean) {
  const node = designer?.state.selectedNode;
  if (!node || !slotName) return;

  if (enabled) {
    if (!node.slots) {
      node.slots = {};
    }
    if (!Array.isArray(node.slots[slotName])) {
      node.slots[slotName] = [];
    }
  } else if (node.slots && slotName in node.slots) {
    delete node.slots[slotName];
    if (Object.keys(node.slots).length === 0) {
      delete node.slots;
    }
  }
}

function toggleExpand(key: string) {
  expandedKey.value = expandedKey.value === key ? null : key;
}

function updateColumn(index: number, patch: Partial<TableColumnItem>) {
  const next = deepClone(columnList.value);
  const current = next[index];
  if (!current) return;
  next[index] = { ...current, ...patch };
  emit('update:modelValue', next);
}

function handleColumnTypeChange(index: number, nextType: string) {
  const current = columnList.value[index];
  if (!current) return;
  if (nextType === 'index') {
    if (current.slotName) {
      syncNodeSlot(current.slotName, false);
    }
    updateColumn(index, {
      align: current.align ?? 'center',
      columnType: 'index',
      customSlot: false,
      defaultSortOrder: '',
      filters: undefined,
      slotName: undefined,
      sorter: false,
      sortOrder: '',
      title: current.title || '序号',
      width: current.width || 64,
    });
  } else {
    updateColumn(index, {
      columnType: 'normal',
    });
  }
}

function handleWidthInput(index: number, raw: string) {
  const trimmed = raw.trim();
  if (!trimmed) {
    updateColumn(index, { width: undefined });
    return;
  }
  const numeric = Number(trimmed);
  updateColumn(index, {
    width:
      Number.isFinite(numeric) && /^\d+$/.test(trimmed) ? numeric : trimmed,
  });
}

function handleOptionalNumberInput(
  index: number,
  field: 'colSpan' | 'maxWidth' | 'minWidth',
  raw: string,
) {
  const trimmed = raw.trim();
  if (!trimmed) {
    updateColumn(index, { [field]: undefined });
    return;
  }
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric)) {
    updateColumn(index, { [field]: numeric });
  }
}

function handleResponsiveInput(index: number, raw: string) {
  const tokens = raw
    .split(/[,，\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  updateColumn(index, {
    responsive: tokens.length > 0 ? tokens : undefined,
  });
}

function getFiltersText(col: TableColumnItem): string {
  if (col.key in filterDraftMap.value) {
    return filterDraftMap.value[col.key];
  }
  return Array.isArray(col.filters) && col.filters.length > 0
    ? JSON.stringify(col.filters)
    : '';
}

function handleFiltersInput(col: TableColumnItem, index: number, raw: string) {
  filterDraftMap.value[col.key] = raw;
  const trimmed = raw.trim();
  if (!trimmed) {
    delete filterErrorMap.value[col.key];
    updateColumn(index, { filters: undefined });
    return;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) {
      filterErrorMap.value[col.key] = '筛选项须为 JSON 数组';
      return;
    }
    delete filterErrorMap.value[col.key];
    updateColumn(index, { filters: parsed as TableFilterItem[] });
  } catch {
    filterErrorMap.value[col.key] =
      'JSON 格式无效，示例: [{"text":"启用","value":1}]';
  }
}

function handleToggleCustomSlot(index: number, enabled: boolean) {
  const current = columnList.value[index];
  if (!current) return;
  const slotName = current.slotName || `cell_${current.key}`;
  syncNodeSlot(slotName, enabled);
  updateColumn(index, {
    customSlot: enabled,
    slotName: enabled ? slotName : undefined,
  });
}

function handleAdd() {
  const nextIndex = columnList.value.length + 1;
  const key = `col_${getUUID(6)}`;
  const newColumn: TableColumnItem = {
    align: 'left',
    columnType: 'normal',
    customSlot: false,
    dataIndex: `col${nextIndex}`,
    key,
    title: `列${nextIndex}`,
  };
  emit('update:modelValue', [...deepClone(columnList.value), newColumn]);
  expandedKey.value = key;
}

function handleDelete(index: number) {
  const next = deepClone(columnList.value);
  const [removed] = next.splice(index, 1);
  if (removed?.slotName) {
    syncNodeSlot(removed.slotName, false);
  }
  if (removed) {
    delete filterDraftMap.value[removed.key];
    delete filterErrorMap.value[removed.key];
    if (expandedKey.value === removed.key) {
      expandedKey.value = null;
    }
  }
  emit('update:modelValue', next);
}
</script>

<template>
  <div class="aigen-tce">
    <div v-if="!columnList.length" class="aigen-tce__empty">
      暂无列配置，点击下方按钮添加列
    </div>

    <VueDraggable
      v-else
      v-model="columnList"
      item-key="key"
      handle=".aigen-tce__drag"
      :animation="150"
      class="aigen-tce__list"
    >
      <div
        v-for="(col, index) in columnList"
        :key="col.key"
        class="aigen-tce__card"
        :class="{ 'is-expanded': expandedKey === col.key }"
      >
        <div class="aigen-tce__header" @click="toggleExpand(col.key)">
          <span class="aigen-tce__drag" title="拖拽排序" @click.stop>
            <AigenIcon name="icon--aigen--drag" />
          </span>
          <span class="aigen-tce__title" :title="col.title || '未命名列'">
            {{ col.title || '未命名列' }}
          </span>
          <span
            v-if="col.columnType === 'index'"
            class="aigen-tce__badge is-index"
          >
            序号
          </span>
          <span v-else-if="col.customSlot" class="aigen-tce__badge is-slot">
            插槽
          </span>
          <span v-else-if="col.dataIndex" class="aigen-tce__field">
            {{ col.dataIndex }}
          </span>
          <button
            type="button"
            class="aigen-tce__icon-btn"
            :title="expandedKey === col.key ? '收起配置' : '展开配置'"
            @click.stop="toggleExpand(col.key)"
          >
            <AigenIcon
              name="icon--aigen--arrow-forward-ios-rounded"
              class="aigen-tce__chevron"
              :class="{ 'is-open': expandedKey === col.key }"
            />
          </button>
          <button
            type="button"
            class="aigen-tce__icon-btn is-danger"
            title="删除列"
            @click.stop="handleDelete(index)"
          >
            <AigenIcon name="icon--aigen--delete-outline-rounded" />
          </button>
        </div>

        <div v-if="expandedKey === col.key" class="aigen-tce__body">
          <div class="aigen-tce__section">基础与尺寸</div>

          <div class="aigen-tce__row">
            <label class="aigen-tce__label">列类型</label>
            <div class="aigen-tce__ctrl">
              <StyleSelect
                :model-value="col.columnType || 'normal'"
                :options="columnTypeOptions"
                @update:model-value="handleColumnTypeChange(index, $event)"
              />
            </div>
          </div>

          <div class="aigen-tce__row">
            <label class="aigen-tce__label">列标题</label>
            <div class="aigen-tce__ctrl">
              <input
                type="text"
                class="aigen-tce__input"
                :value="col.title"
                placeholder="请输入列标题"
                @input="
                  updateColumn(index, {
                    title: ($event.target as HTMLInputElement).value,
                  })
                "
              />
            </div>
          </div>

          <div class="aigen-tce__row">
            <label class="aigen-tce__label">列标识</label>
            <div class="aigen-tce__ctrl">
              <input
                type="text"
                class="aigen-tce__input"
                :value="col.key"
                placeholder="唯一 key"
                @input="
                  updateColumn(index, {
                    key: ($event.target as HTMLInputElement).value || col.key,
                  })
                "
              />
            </div>
          </div>

          <div v-if="col.columnType !== 'index'" class="aigen-tce__row">
            <label class="aigen-tce__label">绑定字段</label>
            <div class="aigen-tce__ctrl">
              <input
                type="text"
                class="aigen-tce__input"
                :value="col.dataIndex ?? ''"
                placeholder="如 name / user.name"
                @input="
                  updateColumn(index, {
                    dataIndex: ($event.target as HTMLInputElement).value,
                  })
                "
              />
            </div>
          </div>

          <div class="aigen-tce__row">
            <label class="aigen-tce__label">列宽</label>
            <div class="aigen-tce__ctrl">
              <input
                type="text"
                class="aigen-tce__input"
                :value="col.width ?? ''"
                placeholder="自适应（如 120 或 20%）"
                @input="
                  handleWidthInput(
                    index,
                    ($event.target as HTMLInputElement).value,
                  )
                "
              />
            </div>
          </div>

          <div class="aigen-tce__row">
            <label class="aigen-tce__label">宽限范围</label>
            <div class="aigen-tce__ctrl aigen-tce__split">
              <input
                type="number"
                class="aigen-tce__input"
                :value="col.minWidth ?? ''"
                placeholder="最小宽"
                @input="
                  handleOptionalNumberInput(
                    index,
                    'minWidth',
                    ($event.target as HTMLInputElement).value,
                  )
                "
              />
              <input
                type="number"
                class="aigen-tce__input"
                :value="col.maxWidth ?? ''"
                placeholder="最大宽"
                @input="
                  handleOptionalNumberInput(
                    index,
                    'maxWidth',
                    ($event.target as HTMLInputElement).value,
                  )
                "
              />
            </div>
          </div>

          <div class="aigen-tce__row">
            <label class="aigen-tce__label">对齐方式</label>
            <div class="aigen-tce__ctrl">
              <StyleSelect
                :model-value="col.align || 'left'"
                :options="alignOptions"
                @update:model-value="
                  updateColumn(index, {
                    align: $event as 'center' | 'left' | 'right',
                  })
                "
              />
            </div>
          </div>

          <div class="aigen-tce__row">
            <label class="aigen-tce__label">固定列</label>
            <div class="aigen-tce__ctrl">
              <StyleSelect
                :model-value="col.fixed || ''"
                :options="fixedOptions"
                @update:model-value="
                  updateColumn(index, {
                    fixed: $event as '' | 'left' | 'right',
                  })
                "
              />
            </div>
          </div>

          <div class="aigen-tce__row">
            <label class="aigen-tce__label">合并表头</label>
            <div class="aigen-tce__ctrl">
              <input
                type="number"
                min="0"
                class="aigen-tce__input"
                :value="col.colSpan ?? ''"
                placeholder="colSpan（0 隐藏表头）"
                @input="
                  handleOptionalNumberInput(
                    index,
                    'colSpan',
                    ($event.target as HTMLInputElement).value,
                  )
                "
              />
            </div>
          </div>

          <div class="aigen-tce__row">
            <label class="aigen-tce__label">响应断点</label>
            <div class="aigen-tce__ctrl">
              <input
                type="text"
                class="aigen-tce__input"
                :value="(col.responsive ?? []).join(',')"
                placeholder="如 md,lg,xl"
                @input="
                  handleResponsiveInput(
                    index,
                    ($event.target as HTMLInputElement).value,
                  )
                "
              />
            </div>
          </div>

          <div class="aigen-tce__row">
            <label class="aigen-tce__label">列类名</label>
            <div class="aigen-tce__ctrl">
              <input
                type="text"
                class="aigen-tce__input"
                :value="col.className ?? ''"
                placeholder="自定义 className"
                @input="
                  updateColumn(index, {
                    className: ($event.target as HTMLInputElement).value,
                  })
                "
              />
            </div>
          </div>

          <template v-if="col.columnType !== 'index'">
            <div class="aigen-tce__section">排序与筛选</div>

            <div class="aigen-tce__row">
              <label class="aigen-tce__label">默认排序</label>
              <div class="aigen-tce__ctrl">
                <StyleSelect
                  :model-value="col.defaultSortOrder || ''"
                  :options="sortOrderOptions"
                  @update:model-value="
                    updateColumn(index, {
                      defaultSortOrder: $event as '' | 'ascend' | 'descend',
                    })
                  "
                />
              </div>
            </div>

            <div class="aigen-tce__row">
              <label class="aigen-tce__label">受控排序</label>
              <div class="aigen-tce__ctrl">
                <StyleSelect
                  :model-value="col.sortOrder || ''"
                  :options="sortOrderOptions"
                  @update:model-value="
                    updateColumn(index, {
                      sortOrder: $event as '' | 'ascend' | 'descend',
                    })
                  "
                />
              </div>
            </div>

            <div class="aigen-tce__row">
              <label class="aigen-tce__label">筛选模式</label>
              <div class="aigen-tce__ctrl">
                <StyleSelect
                  :model-value="col.filterMode || 'menu'"
                  :options="filterModeOptions"
                  @update:model-value="
                    updateColumn(index, {
                      filterMode: $event as 'menu' | 'tree',
                    })
                  "
                />
              </div>
            </div>

            <div class="aigen-tce__row is-top">
              <label class="aigen-tce__label">筛选项</label>
              <div class="aigen-tce__ctrl">
                <textarea
                  rows="2"
                  class="aigen-tce__textarea"
                  :value="getFiltersText(col)"
                  :placeholder="filterPlaceholder"
                  @input="
                    handleFiltersInput(
                      col,
                      index,
                      ($event.target as HTMLTextAreaElement).value,
                    )
                  "
                ></textarea>
                <div v-if="filterErrorMap[col.key]" class="aigen-tce__error">
                  {{ filterErrorMap[col.key] }}
                </div>
              </div>
            </div>
          </template>

          <div class="aigen-tce__section">交互与插槽</div>

          <div class="aigen-tce__switches">
            <label class="aigen-tce__switch-item">
              <input
                type="checkbox"
                :checked="Boolean(col.ellipsis)"
                @change="
                  updateColumn(index, {
                    ellipsis: ($event.target as HTMLInputElement).checked,
                  })
                "
              />
              <span>超长省略</span>
            </label>

            <label class="aigen-tce__switch-item">
              <input
                type="checkbox"
                :checked="Boolean(col.resizable)"
                @change="
                  updateColumn(index, {
                    resizable: ($event.target as HTMLInputElement).checked,
                  })
                "
              />
              <span>可调列宽</span>
            </label>

            <label
              v-if="col.columnType !== 'index'"
              class="aigen-tce__switch-item"
            >
              <input
                type="checkbox"
                :checked="Boolean(col.sorter)"
                @change="
                  updateColumn(index, {
                    sorter: ($event.target as HTMLInputElement).checked,
                  })
                "
              />
              <span>允许排序</span>
            </label>

            <label
              v-if="col.columnType !== 'index'"
              class="aigen-tce__switch-item"
            >
              <input
                type="checkbox"
                :checked="col.filterMultiple !== false"
                @change="
                  updateColumn(index, {
                    filterMultiple: ($event.target as HTMLInputElement).checked,
                  })
                "
              />
              <span>多选筛选</span>
            </label>

            <label
              v-if="col.columnType !== 'index'"
              class="aigen-tce__switch-item"
            >
              <input
                type="checkbox"
                :checked="Boolean(col.filterSearch)"
                @change="
                  updateColumn(index, {
                    filterSearch: ($event.target as HTMLInputElement).checked,
                  })
                "
              />
              <span>筛选搜索</span>
            </label>

            <label
              v-if="col.columnType !== 'index'"
              class="aigen-tce__switch-item"
            >
              <input
                type="checkbox"
                :checked="Boolean(col.customSlot)"
                @change="
                  handleToggleCustomSlot(
                    index,
                    ($event.target as HTMLInputElement).checked,
                  )
                "
              />
              <span>自定义插槽</span>
            </label>
          </div>

          <div v-if="col.customSlot" class="aigen-tce__slot-tip">
            <span>已启用画布插槽（</span>
            <code>{{ col.slotName }}</code>
            <span>
              ）：可直接将组件拖入画布第 1 行「{{
                col.title || '当前列'
              }}」单元格
            </span>
          </div>
        </div>
      </div>
    </VueDraggable>

    <button type="button" class="aigen-tce__add-btn" @click="handleAdd">
      <AigenIcon name="icon--aigen--add-rounded" />
      <span>添加列</span>
    </button>
  </div>
</template>

<style scoped lang="less">
.aigen-tce {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
}

.aigen-tce__empty {
  padding: 12px 8px;
  border: 1px dashed var(--aigen-border, #e2e8f0);
  border-radius: 4px;
  color: var(--aigen-text-helper, #94a3b8);
  font-size: 12px;
  text-align: center;
}

.aigen-tce__list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.aigen-tce__card {
  border: 1px solid var(--aigen-border, #e2e8f0);
  border-radius: 4px;
  background: var(--aigen-background, #ffffff);
  transition: border-color 0.15s ease;

  &.is-expanded {
    border-color: color-mix(
      in oklch,
      var(--aigen-primary, #1677ff) 45%,
      transparent
    );
  }
}

.aigen-tce__header {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 2px 6px;
  cursor: pointer;
  user-select: none;
}

.aigen-tce__drag {
  display: inline-flex;
  align-items: center;
  color: var(--aigen-text-helper, #94a3b8);
  font-size: 13px;
  cursor: grab;

  &:active {
    cursor: grabbing;
  }
}

.aigen-tce__title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--aigen-text-main, #1e293b);
  font-size: 12px;
  font-weight: 500;
}

.aigen-tce__field {
  max-width: 72px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--aigen-text-helper, #94a3b8);
  font-family: monospace;
  font-size: 11px;
}

.aigen-tce__badge {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 3px;
  font-size: 10px;
  line-height: 16px;

  &.is-slot {
    background: color-mix(
      in oklch,
      var(--aigen-primary, #1677ff) 12%,
      transparent
    );
    color: var(--aigen-primary, #1677ff);
  }

  &.is-index {
    background: color-mix(
      in oklch,
      var(--aigen-foreground, #0f172a) 8%,
      transparent
    );
    color: var(--aigen-text-secondary, #475569);
  }
}

.aigen-tce__icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--aigen-text-helper, #94a3b8);
  font-size: 12px;
  cursor: pointer;
  transition:
    color 0.15s ease,
    background-color 0.15s ease;

  &:hover {
    background: var(--aigen-secondary, rgba(15, 23, 42, 0.06));
    color: var(--aigen-text-main, #1e293b);
  }

  &.is-danger:hover {
    color: var(--aigen-destructive, #ff4d4f);
  }
}

.aigen-tce__chevron {
  font-size: 10px;
  transition: transform 0.15s ease;

  &.is-open {
    transform: rotate(90deg);
  }
}

.aigen-tce__body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-top: 1px solid var(--aigen-border, #e2e8f0);
  background: var(--aigen-secondary-background, rgba(248, 250, 252, 0.7));
}

.aigen-tce__section {
  padding-top: 2px;
  color: var(--aigen-text-helper, #94a3b8);
  font-size: 11px;
  font-weight: 500;
}

.aigen-tce__row {
  display: flex;
  align-items: center;
  gap: 8px;

  &.is-top {
    align-items: flex-start;

    .aigen-tce__label {
      line-height: 24px;
    }
  }
}

.aigen-tce__label {
  flex-shrink: 0;
  width: 56px;
  color: var(--aigen-text-secondary, #475569);
  font-size: 12px;
}

.aigen-tce__ctrl {
  flex: 1;
  min-width: 0;
}

.aigen-tce__split {
  display: flex;
  gap: 6px;
}

.aigen-tce__input,
.aigen-tce__textarea {
  width: 100%;
  padding: 0 8px;
  border: 1px solid var(--aigen-border, #e2e8f0);
  border-radius: 4px;
  background: var(--aigen-background, #ffffff);
  color: var(--aigen-text-main, #1e293b);
  font-size: 12px;
  box-sizing: border-box;
  outline: none;
  transition: border-color 0.15s ease;

  &:focus {
    border-color: var(--aigen-primary, #1677ff);
  }

  &::placeholder {
    color: var(--aigen-text-helper, #94a3b8);
  }
}

.aigen-tce__input {
  height: 26px;
}

.aigen-tce__textarea {
  min-height: 48px;
  padding: 4px 8px;
  font-family: monospace;
  font-size: 11px;
  line-height: 1.45;
  resize: vertical;
}

.aigen-tce__error {
  margin-top: 3px;
  color: var(--aigen-destructive, #ff4d4f);
  font-size: 11px;
}

.aigen-tce__switches {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding-top: 2px;
}

.aigen-tce__switch-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--aigen-text-main, #1e293b);
  font-size: 12px;
  cursor: pointer;
  user-select: none;

  input[type='checkbox'] {
    margin: 0;
    accent-color: var(--aigen-primary, #1677ff);
    cursor: pointer;
  }
}

.aigen-tce__slot-tip {
  padding: 5px 8px;
  border-radius: 4px;
  background: color-mix(
    in oklch,
    var(--aigen-primary, #1677ff) 8%,
    transparent
  );
  color: var(--aigen-primary, #1677ff);
  font-size: 11px;
  line-height: 1.45;

  code {
    font-family: monospace;
  }
}

.aigen-tce__add-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 100%;
  height: 26px;
  padding: 0 10px;
  border: 1px dashed var(--aigen-border, #cbd5e1);
  border-radius: 4px;
  background: transparent;
  color: var(--aigen-text-main, #1e293b);
  font-size: 12px;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    color 0.15s ease,
    background-color 0.15s ease;

  &:hover {
    border-color: var(--aigen-primary, #1677ff);
    color: var(--aigen-primary, #1677ff);
    background: color-mix(
      in oklch,
      var(--aigen-primary, #1677ff) 4%,
      transparent
    );
  }
}
</style>
