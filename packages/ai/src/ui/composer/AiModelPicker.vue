<script lang="ts" setup>
import type { ProviderModelGroup } from './composerSources';

import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue';

import AiIcon from '../components/AiIcon.vue';

defineOptions({ name: 'AiModelPicker' });

const props = defineProps<{
  activeModel: string;
  activeProviderId: string;
  groups: ProviderModelGroup[];
}>();

const emit = defineEmits<{
  (e: 'manageProviders'): void;
  (e: 'select', providerId: string, modelId: string): void;
}>();

const rootRef = ref<HTMLDivElement | null>(null);
const triggerRef = ref<HTMLButtonElement | null>(null);
const listRef = ref<HTMLDivElement | null>(null);
const isOpen = ref(false);
const activeIndex = ref(0);
const menuStyle = ref<Record<string, string>>({});

interface FlatOption {
  badge?: string;
  modelId: string;
  providerId: string;
  providerName: string;
}

const flatOptions = computed<FlatOption[]>(() => {
  const out: FlatOption[] = [];
  for (const g of props.groups) {
    for (const m of g.models) {
      out.push({
        badge: g.badge,
        modelId: m,
        providerId: g.providerId,
        providerName: g.providerName,
      });
    }
  }
  return out;
});

const displayLabel = computed(() => props.activeModel || '模型');

const activeProviderName = computed(() => {
  const g = props.groups.find(
    (item) => item.providerId === props.activeProviderId,
  );
  return g?.providerName ?? '';
});

function getOptionIndex(providerId: string, modelId: string): number {
  return flatOptions.value.findIndex(
    (item) => item.providerId === providerId && item.modelId === modelId,
  );
}

function updatePosition() {
  const trigger = triggerRef.value;
  if (!trigger) return;
  const rect = trigger.getBoundingClientRect();
  const composerRect = trigger.closest('.ai-composer')?.getBoundingClientRect();
  const anchorTop = composerRect ? composerRect.top : rect.top;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const margin = 10;
  const gap = 8;
  const menuWidth = Math.min(276, vw - margin * 2);
  let left = composerRect ? composerRect.left + 8 : rect.left;
  if (left + menuWidth > vw - margin) {
    left = Math.max(margin, vw - margin - menuWidth);
  }
  const spaceAbove = anchorTop - margin - gap;
  menuStyle.value = {
    bottom: `${Math.round(vh - anchorTop + gap)}px`,
    left: `${Math.round(Math.max(margin, left))}px`,
    maxHeight: `${Math.max(160, Math.min(310, spaceAbove))}px`,
    width: `${Math.round(menuWidth)}px`,
  };
}

function openMenu() {
  if (isOpen.value) return;
  const currentIdx = getOptionIndex(props.activeProviderId, props.activeModel);
  activeIndex.value = Math.max(currentIdx, 0);
  updatePosition();
  isOpen.value = true;
  void nextTick(() => {
    updatePosition();
    scrollActiveIntoView();
  });
}

function closeMenu() {
  isOpen.value = false;
}

function toggleMenu() {
  if (isOpen.value) closeMenu();
  else openMenu();
}

function handleSelect(providerId: string, modelId: string) {
  emit('select', providerId, modelId);
  closeMenu();
}

function handleManage() {
  closeMenu();
  emit('manageProviders');
}

function scrollActiveIntoView() {
  const container = listRef.value;
  if (!container) return;
  const rows = container.querySelectorAll<HTMLElement>('[role="option"]');
  rows[activeIndex.value]?.scrollIntoView({ block: 'nearest' });
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && isOpen.value) {
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    return;
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    if (!isOpen.value) {
      openMenu();
      return;
    }
    if (flatOptions.value.length > 0) {
      activeIndex.value = (activeIndex.value + 1) % flatOptions.value.length;
      void nextTick(() => scrollActiveIntoView());
    }
    return;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    if (!isOpen.value) {
      openMenu();
      return;
    }
    if (flatOptions.value.length > 0) {
      activeIndex.value =
        (activeIndex.value - 1 + flatOptions.value.length) %
        flatOptions.value.length;
      void nextTick(() => scrollActiveIntoView());
    }
    return;
  }
  if ((event.key === 'Enter' || event.key === ' ') && isOpen.value) {
    event.preventDefault();
    const item = flatOptions.value[activeIndex.value];
    if (item) handleSelect(item.providerId, item.modelId);
    return;
  }
  if (event.key === 'Tab' && isOpen.value) {
    closeMenu();
  }
}

function onPointerDownOutside(event: PointerEvent) {
  if (!isOpen.value) return;
  const target = event.target as Node | null;
  if (target && rootRef.value?.contains(target)) return;
  closeMenu();
}

watch(
  () => flatOptions.value.length,
  (len) => {
    if (len === 0) activeIndex.value = 0;
    else if (activeIndex.value >= len) activeIndex.value = len - 1;
  },
);

onMounted(() => {
  window.addEventListener('pointerdown', onPointerDownOutside, true);
  window.addEventListener('resize', updatePosition);
});

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onPointerDownOutside, true);
  window.removeEventListener('resize', updatePosition);
});

defineExpose({ closeMenu, isOpen });
</script>

<template>
  <div ref="rootRef" class="ai-mpicker">
    <button
      ref="triggerRef"
      type="button"
      class="ai-mpicker__trigger"
      :class="{ 'is-open': isOpen }"
      :title="
        activeProviderName
          ? `${activeProviderName} · ${displayLabel}`
          : displayLabel
      "
      aria-label="选择模型"
      :aria-expanded="isOpen"
      aria-haspopup="listbox"
      @click="toggleMenu"
      @keydown="handleKeydown"
    >
      <span class="ai-mpicker__label">{{ displayLabel }}</span>
      <AiIcon name="chevron-down" :size="12" class="ai-mpicker__arrow" />
    </button>

    <Transition name="ai-mpicker-pop">
      <div
        v-if="isOpen"
        class="ai-mpicker__menu"
        :style="menuStyle"
        role="listbox"
        aria-label="切换服务商与模型"
        @mousedown.prevent
      >
        <div ref="listRef" class="ai-mpicker__list">
          <div v-if="groups.length === 0" class="ai-mpicker__empty">
            暂无已配置服务商，请先前往设置添加
          </div>

          <div
            v-for="group in groups"
            :key="group.providerId"
            class="ai-mpicker__group"
          >
            <div class="ai-mpicker__group-head">
              <span class="ai-mpicker__group-name">
                {{ group.providerName }}
              </span>
              <span
                v-if="group.badge"
                class="ai-mpicker__group-badge"
                :class="{ 'is-warn': group.badge === '未配密钥' }"
              >
                {{ group.badge }}
              </span>
            </div>

            <button
              v-for="modelId in group.models"
              :key="`${group.providerId}:${modelId}`"
              type="button"
              role="option"
              class="ai-mpicker__row"
              :class="{
                'is-active':
                  activeIndex === getOptionIndex(group.providerId, modelId),
                'is-selected':
                  group.providerId === activeProviderId &&
                  modelId === activeModel,
              }"
              :aria-selected="
                group.providerId === activeProviderId && modelId === activeModel
              "
              @mouseenter="
                activeIndex = getOptionIndex(group.providerId, modelId)
              "
              @click="handleSelect(group.providerId, modelId)"
            >
              <AiIcon name="bot" :size="13" class="ai-mpicker__row-icon" />
              <span class="ai-mpicker__row-name">{{ modelId }}</span>
              <AiIcon
                v-if="
                  group.providerId === activeProviderId &&
                  modelId === activeModel
                "
                name="check"
                :size="13"
                class="ai-mpicker__check"
              />
            </button>
          </div>
        </div>

        <button type="button" class="ai-mpicker__manage" @click="handleManage">
          <AiIcon name="settings" :size="13" />
          <span>管理服务商与模型…</span>
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.ai-mpicker {
  position: relative;
  min-width: 0;
  flex: 0 1 136px;
}

.ai-mpicker__trigger {
  width: 100%;
  min-width: 0;
  height: 28px;
  padding: 0 7px 0 9px;
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 3px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--ai-text-secondary);
  font-family: var(--ai-font-sans);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 0.14s var(--ai-ease),
    color 0.14s var(--ai-ease);
}

.ai-mpicker__trigger:hover,
.ai-mpicker__trigger.is-open {
  background: var(--ai-surface-hover);
  color: var(--ai-text);
}

.ai-mpicker__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  text-align: left;
}

.ai-mpicker__arrow {
  flex-shrink: 0;
  color: var(--ai-text-muted);
  transition:
    transform 0.18s var(--ai-ease),
    color 0.14s var(--ai-ease);
}

.ai-mpicker__trigger.is-open .ai-mpicker__arrow {
  transform: rotate(180deg);
  color: var(--ai-primary);
}

.ai-mpicker__menu {
  position: fixed;
  width: 268px;
  max-width: calc(100vw - 24px);
  z-index: 1400;
  display: flex;
  flex-direction: column;
  max-height: 300px;
  border-radius: var(--ai-radius-menu);
  background: var(--ai-surface-popover);
  box-shadow: var(--ai-shadow-menu);
  overflow: hidden;
  transform-origin: bottom left;
}

.ai-mpicker__list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ai-mpicker__group {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.ai-mpicker__group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 4px 8px 3px;
}

.ai-mpicker__group-name {
  font-size: 11px;
  font-weight: 600;
  color: var(--ai-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-mpicker__group-badge {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--ai-surface-subtle);
  color: var(--ai-text-muted);
  font-size: 10px;
  line-height: 15px;
}

.ai-mpicker__group-badge.is-warn {
  background: var(--ai-warning-soft);
  color: var(--ai-warning);
}

.ai-mpicker__row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--ai-text);
  font-family: var(--ai-font-sans);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.1s var(--ai-ease);
}

.ai-mpicker__row.is-active {
  background: var(--ai-surface-hover);
}

.ai-mpicker__row.is-selected {
  background: var(--ai-primary-soft);
  color: var(--ai-primary);
  font-weight: 500;
}

.ai-mpicker__row-icon {
  flex-shrink: 0;
  color: var(--ai-text-muted);
}

.ai-mpicker__row.is-selected .ai-mpicker__row-icon {
  color: var(--ai-primary);
}

.ai-mpicker__row-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-mpicker__check {
  flex-shrink: 0;
  color: var(--ai-primary);
}

.ai-mpicker__empty {
  padding: 16px 10px;
  text-align: center;
  font-size: 12px;
  color: var(--ai-text-muted);
}

.ai-mpicker__manage {
  width: 100%;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 8px 12px;
  border: 0;
  border-top: 1px solid var(--ai-border);
  background: var(--ai-surface-chrome);
  color: var(--ai-text-secondary);
  font-family: var(--ai-font-sans);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 0.12s var(--ai-ease),
    color 0.12s var(--ai-ease);
}

.ai-mpicker__manage:hover {
  background: var(--ai-surface-hover);
  color: var(--ai-text);
}

.ai-mpicker-pop-enter-active {
  transition:
    opacity 0.15s var(--ai-ease),
    transform 0.16s cubic-bezier(0.22, 1, 0.36, 1);
}

.ai-mpicker-pop-leave-active {
  transition:
    opacity 0.1s var(--ai-ease),
    transform 0.1s var(--ai-ease);
}

.ai-mpicker-pop-enter-from,
.ai-mpicker-pop-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.985);
}
</style>
