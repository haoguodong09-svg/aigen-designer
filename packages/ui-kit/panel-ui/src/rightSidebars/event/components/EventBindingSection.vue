<script lang="ts" setup>
import type { ActionsModel, ComponentSchema } from '@aigen-designer/types';

import type { BoundEventEntry } from '../eventHelpers';

import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  toRaw,
  watch,
} from 'vue';
import { VueDraggable } from 'vue-draggable-plus';

import {
  resolveModalDisplayEntries,
  useDesignerContext,
  usePageManager,
} from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';
import {
  deepClone,
  findSchemas,
  getUUID,
  normalizeAction,
} from '@aigen-designer/utils';

import ActionSummary from '../../../components/ActionSummary/index.vue';
import {
  buildEventCategories,
  getBoundEventEntries,
  getEventDisplayLabel,
} from '../eventHelpers';

const props = defineProps<{
  selectedNode: ComponentSchema;
}>();

const emit = defineEmits<{
  (e: 'openScript'): void;
}>();

const designer = useDesignerContext();
const pageManager = usePageManager();
const revoke = designer.revoke;
const componentConfigs = pluginManager.component.getComponentConfigs();
type PendingDrawerTask =
  | { action: ActionsModel; mode: 'edit' }
  | { mode: 'add' };

const ActionDrawerComp = shallowRef<any>(
  pluginManager.component.getResolved?.('aigenActionDrawer') ??
    pluginManager.component.get('aigenActionDrawer'),
);

const actionDrawerRef = ref<any>(null);
const drawerMounted = ref(false);
const pendingDrawerTask = ref<null | PendingDrawerTask>(null);

function preloadActionDrawer() {
  if (!ActionDrawerComp.value) {
    ActionDrawerComp.value =
      pluginManager.component.getResolved?.('aigenActionDrawer') ??
      pluginManager.component.get('aigenActionDrawer');
  }
  const preloadPromise = pluginManager.component.preload?.('aigenActionDrawer');
  if (preloadPromise && typeof preloadPromise.then === 'function') {
    void preloadPromise.then((resolved) => {
      if (resolved && !drawerMounted.value) {
        ActionDrawerComp.value = resolved;
      }
    });
  }
}

function flushPendingDrawerTask(): boolean {
  const task = pendingDrawerTask.value;
  const instance = actionDrawerRef.value;
  if (!task || !instance) return false;
  if (task.mode === 'add') {
    if (typeof instance.handleOpen !== 'function') return false;
    pendingDrawerTask.value = null;
    instance.handleOpen();
    return true;
  }
  if (typeof instance.handleOpenEdit !== 'function') return false;
  pendingDrawerTask.value = null;
  instance.handleOpenEdit(task.action);
  return true;
}

watch(
  actionDrawerRef,
  () => {
    flushPendingDrawerTask();
  },
  { flush: 'post' },
);

onMounted(() => {
  preloadActionDrawer();
});
const pickerOpen = ref(false);
const pickerSearch = ref('');
const showLifecycleInPicker = ref(false);
const pickerContainerRef = ref<HTMLElement | null>(null);

let activeEventType = '';
let editingActionIndex = -1;

const componentEvents = computed(
  () => componentConfigs[props.selectedNode.type ?? '']?.config?.event ?? [],
);

const eventCategories = computed(() =>
  buildEventCategories(componentEvents.value),
);

const filteredCategories = computed(() => {
  const kw = pickerSearch.value.trim().toLowerCase();
  return eventCategories.value
    .map((cat) => {
      const matched = kw
        ? cat.events.filter((ev) => {
            const text =
              `${ev.type} ${getEventDisplayLabel(ev)} ${ev.description ?? ''}`.toLowerCase();
            return text.includes(kw);
          })
        : cat.events;
      return { ...cat, events: matched };
    })
    .filter((cat) => cat.events.length > 0);
});

const boundEntries = computed<BoundEventEntry[]>(() =>
  getBoundEventEntries(props.selectedNode.on, componentEvents.value),
);

const boundTypeSet = computed(
  () => new Set(boundEntries.value.map((entry) => entry.type)),
);

/** 页面中的模态框列表（带同名去重标识） */
const modalEntries = computed(() => {
  const result = findSchemas(designer.pageSchema.schemas, (schema) =>
    Boolean(
      schema.id &&
        pluginManager.component.getConfigByType(schema.type)?.editConstraints
          ?.isModal,
    ),
  );
  const list = Array.isArray(result) ? result : result ? [result] : [];
  return resolveModalDisplayEntries(list);
});

const selectedQuickModalId = ref<string>('');

watch(
  modalEntries,
  (list) => {
    if (list.length === 0) {
      selectedQuickModalId.value = '';
      return;
    }
    if (!list.some((item) => item.schema.id === selectedQuickModalId.value)) {
      selectedQuickModalId.value = list[0]?.schema.id ?? '';
    }
  },
  { immediate: true },
);

/** 当前选中组件是否支持点击类触发快捷关联弹窗 */
const quickModalTriggerEvent = computed<null | string>(() => {
  const node = props.selectedNode;
  if (!node?.type) return null;
  const isSelectedModal = Boolean(
    componentConfigs[node.type]?.editConstraints?.isModal,
  );
  if (isSelectedModal) return null;
  if (componentEvents.value.some((ev) => ev.type === 'click')) {
    return 'click';
  }
  if (['button', 'link'].includes(node.type)) {
    return 'click';
  }
  if (
    node.type === 'tag' &&
    componentEvents.value.some((ev) => ev.type === 'close')
  ) {
    return 'close';
  }
  return null;
});

const showQuickModalBind = computed(() =>
  Boolean(quickModalTriggerEvent.value && modalEntries.value.length > 0),
);

function handleQuickBindModal(methodName: 'close' | 'open' | 'toggle') {
  const eventType = quickModalTriggerEvent.value;
  const targetEntry = modalEntries.value.find(
    (item) => item.schema.id === selectedQuickModalId.value,
  );
  if (!eventType || !targetEntry?.schema.id) return;

  const action: ActionsModel = {
    args: '[]',
    componentId: targetEntry.schema.id,
    enabled: true,
    id: getUUID(),
    methodName,
    type: 'component',
  };
  const currentOn = deepClone(props.selectedNode.on ?? {}) as Record<
    string,
    ActionsModel[]
  >;
  const list = Array.isArray(currentOn[eventType])
    ? [...currentOn[eventType]]
    : [];
  list.push(action);
  currentOn[eventType] = list;
  updateNodeEvents(currentOn, '快捷关联弹窗');

  const verbMap = { close: '关闭', open: '打开', toggle: '切换' };
  pluginManager.global.$message?.success(
    `已绑定「${verbMap[methodName]}${targetEntry.displayName}」`,
  );
}

const hasCustomScript = computed(() =>
  Boolean(designer.pageSchema.script && designer.pageSchema.script.trim()),
);

const hasScriptError = computed(() => pageManager.scriptError.value !== null);

function updateNodeEvents(
  nextOn: Record<string, ActionsModel[]>,
  label = '更新事件动作',
) {
  const cleaned: Record<string, ActionsModel[]> = {};
  for (const [key, list] of Object.entries(nextOn)) {
    if (Array.isArray(list) && list.length > 0) {
      cleaned[key] = list.map((item) => toRaw(item));
    }
  }
  if (Object.keys(cleaned).length > 0) {
    props.selectedNode.on = cleaned;
  } else {
    delete props.selectedNode.on;
  }
  revoke.push(label, true);
}

function handlePickEvent(eventType: string) {
  pickerOpen.value = false;
  pickerSearch.value = '';
  openAddAction(eventType);
}

function openAddAction(eventType: string) {
  activeEventType = eventType;
  editingActionIndex = -1;
  preloadActionDrawer();
  if (
    drawerMounted.value &&
    typeof actionDrawerRef.value?.handleOpen === 'function'
  ) {
    pendingDrawerTask.value = null;
    actionDrawerRef.value.handleOpen();
    return;
  }
  pendingDrawerTask.value = { mode: 'add' };
  drawerMounted.value = true;
  nextTick(() => {
    flushPendingDrawerTask();
  });
}

function openEditAction(
  eventType: string,
  index: number,
  action: ActionsModel,
) {
  activeEventType = eventType;
  editingActionIndex = index;
  preloadActionDrawer();
  if (
    drawerMounted.value &&
    typeof actionDrawerRef.value?.handleOpenEdit === 'function'
  ) {
    pendingDrawerTask.value = null;
    actionDrawerRef.value.handleOpenEdit(action);
    return;
  }
  pendingDrawerTask.value = { action, mode: 'edit' };
  drawerMounted.value = true;
  nextTick(() => {
    flushPendingDrawerTask();
  });
}

function handleDrawerAdd(action: ActionsModel) {
  if (!activeEventType) return;
  const currentOn = deepClone(props.selectedNode.on ?? {});
  const nextList = [...(currentOn[activeEventType] ?? []), action];
  currentOn[activeEventType] = nextList;
  updateNodeEvents(currentOn, '添加事件动作');
}

function handleDrawerEdit(action: ActionsModel) {
  if (!activeEventType || editingActionIndex < 0) return;
  const currentOn = deepClone(props.selectedNode.on ?? {});
  const nextList = [...(currentOn[activeEventType] ?? [])];
  if (editingActionIndex < nextList.length) {
    nextList[editingActionIndex] = action;
    currentOn[activeEventType] = nextList;
    updateNodeEvents(currentOn, '编辑事件动作');
  }
}

function handleToggleEventEnabled(eventType: string, event: Event) {
  const enabled = (event.target as HTMLInputElement).checked;
  const currentOn = deepClone(props.selectedNode.on ?? {});
  const nextList = (currentOn[eventType] ?? []).map((item) => ({
    ...item,
    enabled,
  }));
  currentOn[eventType] = nextList;
  updateNodeEvents(currentOn, enabled ? '启用事件' : '停用事件');
}

function handleRemoveEvent(eventType: string) {
  const currentOn = deepClone(props.selectedNode.on ?? {});
  delete currentOn[eventType];
  updateNodeEvents(currentOn, '移除事件绑定');
}

function handleToggleActionEnabled(
  eventType: string,
  index: number,
  event: Event,
) {
  const enabled = (event.target as HTMLInputElement).checked;
  const currentOn = deepClone(props.selectedNode.on ?? {});
  const nextList = (currentOn[eventType] ?? []).map((item, idx) =>
    idx === index ? { ...item, enabled } : item,
  );
  currentOn[eventType] = nextList;
  updateNodeEvents(currentOn, '切换动作状态');
}

function handleCopyAction(eventType: string, action: ActionsModel) {
  const copy = normalizeAction(deepClone(action));
  if (!copy) return;
  copy.id = getUUID();
  const currentOn = deepClone(props.selectedNode.on ?? {});
  currentOn[eventType] = [...(currentOn[eventType] ?? []), copy];
  updateNodeEvents(currentOn, '复制动作');
}

function handleDeleteAction(eventType: string, index: number) {
  const currentOn = deepClone(props.selectedNode.on ?? {});
  const nextList = (currentOn[eventType] ?? []).filter(
    (_item, idx) => idx !== index,
  );
  if (nextList.length > 0) {
    currentOn[eventType] = nextList;
  } else {
    delete currentOn[eventType];
  }
  updateNodeEvents(currentOn, '删除动作');
}

function handleReorderActions(eventType: string, nextActions: ActionsModel[]) {
  const currentOn = deepClone(props.selectedNode.on ?? {});
  currentOn[eventType] = deepClone(nextActions);
  updateNodeEvents(currentOn, '调整动作顺序');
}

function handleOutsideClick(event: MouseEvent) {
  if (
    pickerOpen.value &&
    pickerContainerRef.value &&
    !pickerContainerRef.value.contains(event.target as Node)
  ) {
    pickerOpen.value = false;
  }
}

watch(pickerOpen, (open) => {
  if (open) {
    window.addEventListener('click', handleOutsideClick);
  } else {
    window.removeEventListener('click', handleOutsideClick);
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('click', handleOutsideClick);
});
</script>

<template>
  <div class="aigen-event-bind-sec">
    <!-- 顶部 50/50 操作行：对标 TinyEngine BindEvents.vue -->
    <div ref="pickerContainerRef" class="aigen-event-bind-head">
      <div class="aigen-event-picker-anchor">
        <button
          type="button"
          class="aigen-event-bind-trigger"
          :class="{ 'is-open': pickerOpen }"
          @click.stop="pickerOpen = !pickerOpen"
        >
          <span>+ 绑定事件</span>
          <svg
            viewBox="0 0 16 16"
            width="12"
            height="12"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M4 6l4 4 4-4" />
          </svg>
        </button>

        <!-- 按需事件选择浮层 -->
        <div v-if="pickerOpen" class="aigen-event-picker-popover" @click.stop>
          <div class="aigen-event-picker-search-wrap">
            <input
              v-model="pickerSearch"
              type="text"
              class="aigen-event-picker-search"
              placeholder="搜索事件名或类型..."
            />
          </div>
          <div class="aigen-event-picker-body">
            <template v-for="cat in filteredCategories" :key="cat.key">
              <div
                v-if="
                  cat.key !== 'lifecycle_component' ||
                  showLifecycleInPicker ||
                  pickerSearch.trim()
                "
                class="aigen-event-picker-group"
              >
                <div class="aigen-event-picker-group__title">
                  {{ cat.title }}
                </div>
                <button
                  v-for="ev in cat.events"
                  :key="ev.type"
                  type="button"
                  class="aigen-event-picker-item"
                  :title="ev.description || ev.type"
                  @click="handlePickEvent(ev.type)"
                >
                  <span class="aigen-event-picker-item__label">
                    {{ getEventDisplayLabel(ev) }}
                  </span>
                  <span class="aigen-event-picker-item__right">
                    <code class="aigen-event-picker-item__code">
                      {{ ev.type }}
                    </code>
                    <span
                      v-if="boundTypeSet.has(ev.type)"
                      class="aigen-event-picker-item__bound"
                    >
                      已绑
                    </span>
                  </span>
                </button>
              </div>
              <button
                v-else
                type="button"
                class="aigen-event-picker-more"
                @click="showLifecycleInPicker = true"
              >
                + 展开组件生命周期事件（{{ cat.events.length }}）
              </button>
            </template>
            <div
              v-if="filteredCategories.length === 0"
              class="aigen-behavior-quiet-empty"
            >
              未找到匹配的事件
            </div>
          </div>
        </div>
      </div>

      <button
        type="button"
        class="aigen-event-script-btn"
        @click="emit('openScript')"
      >
        <span>页面脚本</span>
        <span
          v-if="hasScriptError"
          class="aigen-event-script-dot is-error"
          title="页面脚本存在语法异常"
        ></span>
        <span
          v-else-if="hasCustomScript"
          class="aigen-event-script-dot is-active"
          title="已配置页面自定义脚本"
        ></span>
      </button>
    </div>

    <!-- 快捷关联页面弹窗（企业级实线分段条，仅触发组件且存在弹窗时显示） -->
    <div v-if="showQuickModalBind" class="aigen-quick-modal-bind">
      <div class="aigen-quick-modal-bind__head">
        <span class="aigen-quick-modal-bind__title">弹窗快捷动作</span>
        <select
          v-if="modalEntries.length > 1"
          v-model="selectedQuickModalId"
          class="aigen-quick-modal-bind__select"
          aria-label="选择目标弹窗"
        >
          <option
            v-for="entry in modalEntries"
            :key="entry.schema.id"
            :value="entry.schema.id"
          >
            {{ entry.displayName }}
          </option>
        </select>
        <span
          v-else-if="modalEntries[0]"
          class="aigen-quick-modal-bind__target"
          :title="modalEntries[0].displayName"
        >
          {{ modalEntries[0].displayName }}
        </span>
      </div>
      <div
        class="aigen-quick-modal-bind__actions"
        role="group"
        aria-label="快捷绑定弹窗动作"
      >
        <button
          type="button"
          class="aigen-quick-modal-seg-btn"
          @click="handleQuickBindModal('open')"
        >
          打开
        </button>
        <button
          type="button"
          class="aigen-quick-modal-seg-btn"
          @click="handleQuickBindModal('close')"
        >
          关闭
        </button>
        <button
          type="button"
          class="aigen-quick-modal-seg-btn"
          @click="handleQuickBindModal('toggle')"
        >
          切换
        </button>
      </div>
    </div>

    <!-- 已绑定事件列表（仅展示有动作的事件，零空骨架噪音） -->
    <div v-if="boundEntries.length" class="aigen-bound-event-list">
      <div
        v-for="entry in boundEntries"
        :key="entry.type"
        class="aigen-bound-event-card"
        :class="{ 'is-disabled': !entry.enabled }"
      >
        <div class="aigen-bound-event-card__head">
          <div class="aigen-bound-event-card__title">
            <span
              class="aigen-bound-event-card__name"
              :title="entry.description"
            >
              {{ entry.label }}
            </span>
            <code class="aigen-bound-event-card__type">{{ entry.type }}</code>
          </div>
          <div class="aigen-bound-event-card__ops">
            <label
              class="aigen-tiny-switch is-small"
              :class="{ 'is-checked': entry.enabled }"
              title="启停用该事件全部动作"
            >
              <input
                type="checkbox"
                class="aigen-tiny-switch__input"
                :checked="entry.enabled"
                @change="handleToggleEventEnabled(entry.type, $event)"
              />
              <span class="aigen-tiny-switch__track"></span>
            </label>
            <button
              type="button"
              class="aigen-behavior-icon-btn"
              title="追加动作"
              aria-label="追加动作"
              @click="openAddAction(entry.type)"
            >
              <svg
                viewBox="0 0 16 16"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                aria-hidden="true"
              >
                <path d="M8 3.5v9M3.5 8h9" />
              </svg>
            </button>
            <button
              type="button"
              class="aigen-behavior-icon-btn is-danger"
              title="解绑事件"
              aria-label="解绑事件"
              @click="handleRemoveEvent(entry.type)"
            >
              <svg
                viewBox="0 0 24 24"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M3 6h18" />
                <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
              </svg>
            </button>
          </div>
        </div>

        <VueDraggable
          :model-value="entry.actions"
          item-key="id"
          handle=".aigen-action-drag"
          :animation="180"
          class="aigen-bound-event-card__body"
          @update:model-value="handleReorderActions(entry.type, $event)"
        >
          <div
            v-for="(action, idx) in entry.actions"
            :key="action.id ?? idx"
            class="aigen-bound-action-row"
            :class="{
              'is-disabled': normalizeAction(action)?.enabled === false,
            }"
          >
            <span class="aigen-action-drag" title="拖拽排序">
              <svg
                viewBox="0 0 16 16"
                width="12"
                height="12"
                fill="currentColor"
                aria-hidden="true"
              >
                <circle cx="5.5" cy="3.5" r="1.1" />
                <circle cx="10.5" cy="3.5" r="1.1" />
                <circle cx="5.5" cy="8" r="1.1" />
                <circle cx="10.5" cy="8" r="1.1" />
                <circle cx="5.5" cy="12.5" r="1.1" />
                <circle cx="10.5" cy="12.5" r="1.1" />
              </svg>
            </span>
            <div
              class="aigen-bound-action-row__summary"
              @click="openEditAction(entry.type, idx, action)"
            >
              <ActionSummary
                :action="action"
                :page-schema="designer.pageSchema"
              />
            </div>
            <div class="aigen-bound-action-row__ops">
              <label
                class="aigen-tiny-switch is-small"
                :class="{
                  'is-checked': normalizeAction(action)?.enabled !== false,
                }"
                title="启停用动作"
              >
                <input
                  type="checkbox"
                  class="aigen-tiny-switch__input"
                  :checked="normalizeAction(action)?.enabled !== false"
                  @change="handleToggleActionEnabled(entry.type, idx, $event)"
                />
                <span class="aigen-tiny-switch__track"></span>
              </label>
              <button
                type="button"
                class="aigen-behavior-icon-btn"
                title="编辑动作"
                aria-label="编辑动作"
                @click="openEditAction(entry.type, idx, action)"
              >
                <svg
                  viewBox="0 0 24 24"
                  width="14"
                  height="14"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12 20h9" />
                  <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
                </svg>
              </button>
              <button
                type="button"
                class="aigen-behavior-icon-btn"
                title="复制动作"
                aria-label="复制动作"
                @click="handleCopyAction(entry.type, action)"
              >
                <svg
                  viewBox="0 0 24 24"
                  width="14"
                  height="14"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <rect x="9" y="9" width="11" height="11" rx="2" />
                  <path
                    d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"
                  />
                </svg>
              </button>
              <button
                type="button"
                class="aigen-behavior-icon-btn is-danger"
                title="删除动作"
                aria-label="删除动作"
                @click="handleDeleteAction(entry.type, idx)"
              >
                <svg
                  viewBox="0 0 24 24"
                  width="14"
                  height="14"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 6h18" />
                  <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                  <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
                </svg>
              </button>
            </div>
          </div>
        </VueDraggable>
      </div>
    </div>

    <div v-else class="aigen-behavior-quiet-empty">
      暂无绑定事件，点击上方「+ 绑定事件」添加
    </div>

    <component
      :is="ActionDrawerComp"
      v-if="drawerMounted && ActionDrawerComp"
      ref="actionDrawerRef"
      @add="handleDrawerAdd"
      @edit="handleDrawerEdit"
    />
  </div>
</template>

<style lang="less" scoped>
.aigen-event-bind-sec {
  padding: 0 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.aigen-event-bind-head {
  position: relative;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.aigen-event-picker-anchor {
  position: relative;
}

.aigen-event-bind-trigger,
.aigen-event-script-btn {
  width: 100%;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--aigen-border);
  border-radius: 4px;
  background: var(--aigen-background, #fff);
  color: var(--aigen-text-main);
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  cursor: pointer;
  transition: all 0.15s ease;

  &:hover,
  &.is-open {
    border-color: var(--aigen-primary);
    color: var(--aigen-primary);
    background: var(--aigen-primary-faded);
  }
}

.aigen-event-script-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;

  &.is-active {
    background: var(--aigen-primary, #1677ff);
  }

  &.is-error {
    background: var(--aigen-destructive, #ef4444);
  }
}

.aigen-quick-modal-bind {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 7px 8px;
  border-radius: 4px;
  border: 1px solid var(--aigen-border);
  background: var(--aigen-sidebar, var(--aigen-background));
}

.aigen-quick-modal-bind__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.aigen-quick-modal-bind__title {
  font-size: 11px;
  font-weight: 500;
  color: var(--aigen-text-secondary);
}

.aigen-quick-modal-bind__target {
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--aigen-text-main);
}

.aigen-quick-modal-bind__select {
  max-width: 132px;
  height: 22px;
  padding: 0 6px;
  border-radius: 4px;
  border: 1px solid var(--aigen-border);
  background: var(--aigen-background);
  color: var(--aigen-text-main);
  font-size: 11px;
  font-weight: 500;
  outline: none;
  cursor: pointer;

  &:focus {
    border-color: var(--aigen-primary);
  }
}

.aigen-quick-modal-bind__actions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border: 1px solid var(--aigen-border);
  border-radius: 4px;
  background: var(--aigen-background);
  overflow: hidden;
}

.aigen-quick-modal-seg-btn {
  height: 24px;
  padding: 0 6px;
  border: none;
  border-right: 1px solid var(--aigen-border);
  background: transparent;
  color: var(--aigen-text-secondary);
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;

  &:last-child {
    border-right: none;
  }

  &:hover {
    color: var(--aigen-primary);
    background: var(--aigen-primary-faded);
  }

  &:focus-visible {
    outline: 2px solid var(--aigen-primary);
    outline-offset: -2px;
  }
}

.aigen-event-picker-popover {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  z-index: 60;
  width: 248px;
  border: 1px solid var(--aigen-border);
  border-radius: 6px;
  background: var(--aigen-designer-background, var(--aigen-background, #fff));
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.14);
  overflow: hidden;
}

.aigen-event-picker-search-wrap {
  padding: 8px;
  border-bottom: 1px solid var(--aigen-border);
}

.aigen-event-picker-search {
  width: 100%;
  height: 26px;
  padding: 0 8px;
  box-sizing: border-box;
  border: 1px solid var(--aigen-border);
  border-radius: 4px;
  background: var(--aigen-secondary, rgba(0, 0, 0, 0.02));
  color: var(--aigen-text-main);
  font-size: 12px;
  outline: none;

  &:focus {
    border-color: var(--aigen-primary);
  }
}

.aigen-event-picker-body {
  max-height: 280px;
  overflow-y: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.aigen-event-picker-group__title {
  padding: 2px 6px;
  font-size: 11px;
  color: var(--aigen-text-helper);
}

.aigen-event-picker-item {
  width: 100%;
  padding: 5px 8px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--aigen-text-main);
  font-size: 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  text-align: left;
  cursor: pointer;

  &:hover {
    background: var(--aigen-primary-faded);
    color: var(--aigen-primary);
  }
}

.aigen-event-picker-item__label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aigen-event-picker-item__right {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.aigen-event-picker-item__code {
  font-family: 'SFMono-Regular', Consolas, monospace;
  font-size: 10px;
  color: var(--aigen-text-helper);
}

.aigen-event-picker-item__bound {
  font-size: 10px;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--aigen-primary-faded);
  color: var(--aigen-primary);
}

.aigen-event-picker-more {
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-top: 1px dashed var(--aigen-border);
  background: transparent;
  color: var(--aigen-text-secondary);
  font-size: 11px;
  text-align: left;
  cursor: pointer;

  &:hover {
    color: var(--aigen-primary);
  }
}

.aigen-bound-event-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.aigen-bound-event-card {
  border: 1px solid var(--aigen-border);
  border-radius: 4px;
  overflow: hidden;
  background: var(--aigen-background, #fff);

  &.is-disabled {
    opacity: 0.6;
  }
}

.aigen-bound-event-card__head {
  height: 30px;
  padding: 0 8px;
  background: var(--aigen-secondary, rgba(0, 0, 0, 0.025));
  border-bottom: 1px solid var(--aigen-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.aigen-bound-event-card__title {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 5px;
}

.aigen-bound-event-card__name {
  font-size: 12px;
  font-weight: 500;
  color: var(--aigen-text-main);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aigen-bound-event-card__type {
  font-family: 'SFMono-Regular', Consolas, monospace;
  font-size: 10px;
  color: var(--aigen-text-helper);
  flex-shrink: 0;
}

.aigen-bound-event-card__ops {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.aigen-bound-event-card__body {
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.aigen-bound-action-row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 28px;
  padding: 2px 4px;
  border-radius: 4px;
  transition: background-color 0.15s ease;

  &:hover {
    background: var(--aigen-secondary, rgba(0, 0, 0, 0.03));
  }

  &.is-disabled {
    opacity: 0.55;
  }
}

.aigen-action-drag {
  width: 14px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--aigen-text-helper);
  cursor: move;
  flex-shrink: 0;
}

.aigen-bound-action-row__summary {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  color: var(--aigen-text-main);
  cursor: pointer;

  &:hover {
    color: var(--aigen-primary);
  }
}

.aigen-bound-action-row__ops {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  flex-shrink: 0;
}
</style>
