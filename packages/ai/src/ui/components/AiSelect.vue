<script lang="ts" setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';

import AiIcon from './AiIcon.vue';

export interface AiSelectOption {
  description?: string;
  disabled?: boolean;
  label: string;
  value: string;
}

const props = withDefaults(
  defineProps<{
    actionMode?: boolean;
    ariaLabel?: string;
    disabled?: boolean;
    maxWidth?: string;
    modelValue?: string;
    options: AiSelectOption[];
    placeholder?: string;
    size?: 'md' | 'sm';
    variant?: 'default' | 'pill';
  }>(),
  {
    actionMode: false,
    ariaLabel: undefined,
    disabled: false,
    maxWidth: undefined,
    modelValue: '',
    placeholder: '请选择',
    size: 'md',
    variant: 'default',
  },
);

const emit = defineEmits<{
  (e: 'change', value: string): void;
  (e: 'update:modelValue', value: string): void;
}>();

const triggerRef = ref<HTMLButtonElement | null>(null);
const menuRef = ref<HTMLDivElement | null>(null);
const isOpen = ref(false);
const activeIndex = ref(-1);
const isFlippedTop = ref(false);
const isDarkScope = ref(false);
const menuStyle = ref<Record<string, string>>({});

const selectedOption = computed(() =>
  props.actionMode
    ? undefined
    : props.options.find((opt) => opt.value === props.modelValue),
);

const displayText = computed(() => {
  if (props.actionMode) return props.placeholder;
  return selectedOption.value?.label ?? props.placeholder;
});

function detectDark(): boolean {
  const trigger = triggerRef.value;
  if (trigger?.closest('.dark')) return true;
  if (typeof document !== 'undefined') {
    return document.documentElement.classList.contains('dark');
  }
  return false;
}

function updatePosition() {
  const trigger = triggerRef.value;
  if (!trigger) return;
  const rect = trigger.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const margin = 8;
  const gap = 4;
  const spaceBelow = vh - rect.bottom - margin - gap;
  const spaceAbove = rect.top - margin - gap;

  const estimatedItemHeight = props.options.some((o) => o.description)
    ? 44
    : 32;
  const estimatedHeight = Math.min(
    264,
    props.options.length * estimatedItemHeight + 8,
  );
  const measuredHeight = menuRef.value?.offsetHeight || estimatedHeight;

  const flipTop =
    spaceBelow < Math.min(measuredHeight, 180) && spaceAbove > spaceBelow;
  isFlippedTop.value = flipTop;

  const availHeight = Math.max(
    120,
    Math.min(264, flipTop ? spaceAbove : spaceBelow),
  );
  const minWidth = Math.max(rect.width, props.size === 'sm' ? 148 : rect.width);
  const menuWidth = Math.min(
    vw - margin * 2,
    Math.max(minWidth, menuRef.value?.offsetWidth || 0),
  );

  let left = rect.left;
  if (left + menuWidth > vw - margin) {
    left = Math.max(margin, rect.right - menuWidth);
  }
  left = Math.max(margin, left);

  const style: Record<string, string> = {
    left: `${Math.round(left)}px`,
    maxHeight: `${Math.round(availHeight)}px`,
    minWidth: `${Math.round(minWidth)}px`,
  };

  if (flipTop) {
    style.bottom = `${Math.round(vh - rect.top + gap)}px`;
  } else {
    style.top = `${Math.round(rect.bottom + gap)}px`;
  }

  menuStyle.value = style;
}

function openMenu() {
  if (props.disabled || isOpen.value) return;
  isDarkScope.value = detectDark();
  const currentIdx = props.actionMode
    ? 0
    : props.options.findIndex(
        (o) => o.value === props.modelValue && !o.disabled,
      );
  activeIndex.value = currentIdx >= 0 ? currentIdx : findNextEnabled(0, 1);
  isOpen.value = true;
  updatePosition();
  void nextTick(() => {
    updatePosition();
    scrollActiveIntoView();
  });
  bindGlobalListeners();
}

function closeMenu(restoreFocus = false) {
  if (!isOpen.value) return;
  isOpen.value = false;
  unbindGlobalListeners();
  if (restoreFocus) {
    triggerRef.value?.focus();
  }
}

function toggleMenu() {
  if (isOpen.value) {
    closeMenu();
  } else {
    openMenu();
  }
}

function selectOption(option: AiSelectOption) {
  if (option.disabled) return;
  if (!props.actionMode) {
    emit('update:modelValue', option.value);
  }
  emit('change', option.value);
  closeMenu(true);
}

function findNextEnabled(start: number, step: -1 | 1): number {
  const len = props.options.length;
  if (len === 0) return -1;
  let idx = start;
  for (let i = 0; i < len; i++) {
    const normalized = ((idx % len) + len) % len;
    if (!props.options[normalized]?.disabled) {
      return normalized;
    }
    idx += step;
  }
  return -1;
}

function scrollActiveIntoView() {
  if (!menuRef.value || activeIndex.value < 0) return;
  const items = menuRef.value.querySelectorAll<HTMLElement>('[role="option"]');
  items[activeIndex.value]?.scrollIntoView({ block: 'nearest' });
}

function handleKeydown(event: KeyboardEvent) {
  if (props.disabled) return;
  if (event.key === 'Escape' && isOpen.value) {
    event.preventDefault();
    event.stopPropagation();
    closeMenu(true);
    return;
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    if (!isOpen.value) {
      openMenu();
      return;
    }
    activeIndex.value = findNextEnabled(activeIndex.value + 1, 1);
    scrollActiveIntoView();
    return;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    if (!isOpen.value) {
      openMenu();
      return;
    }
    activeIndex.value = findNextEnabled(activeIndex.value - 1, -1);
    scrollActiveIntoView();
    return;
  }
  if (event.key === 'Home' && isOpen.value) {
    event.preventDefault();
    activeIndex.value = findNextEnabled(0, 1);
    scrollActiveIntoView();
    return;
  }
  if (event.key === 'End' && isOpen.value) {
    event.preventDefault();
    activeIndex.value = findNextEnabled(props.options.length - 1, -1);
    scrollActiveIntoView();
    return;
  }
  if ((event.key === 'Enter' || event.key === ' ') && isOpen.value) {
    event.preventDefault();
    const target = props.options[activeIndex.value];
    if (target) selectOption(target);
    return;
  }
  if (event.key === 'Tab' && isOpen.value) {
    closeMenu(false);
  }
}

function onPointerDownOutside(event: PointerEvent) {
  const target = event.target as Node | null;
  if (!target) return;
  if (triggerRef.value?.contains(target) || menuRef.value?.contains(target)) {
    return;
  }
  closeMenu(false);
}

function onGlobalScroll(event: Event) {
  const target = event.target as Node | null;
  if (target && menuRef.value?.contains(target)) return;
  closeMenu(false);
}

function onWindowResize() {
  if (isOpen.value) updatePosition();
}

function bindGlobalListeners() {
  window.addEventListener('pointerdown', onPointerDownOutside, true);
  window.addEventListener('scroll', onGlobalScroll, true);
  window.addEventListener('resize', onWindowResize);
}

function unbindGlobalListeners() {
  window.removeEventListener('pointerdown', onPointerDownOutside, true);
  window.removeEventListener('scroll', onGlobalScroll, true);
  window.removeEventListener('resize', onWindowResize);
}

watch(
  () => props.options.length,
  () => {
    if (isOpen.value) {
      void nextTick(() => updatePosition());
    }
  },
);

onBeforeUnmount(() => {
  unbindGlobalListeners();
});
</script>

<template>
  <button
    ref="triggerRef"
    type="button"
    class="ai-select-trigger"
    :class="[
      `is-${size}`,
      {
        'is-action': actionMode,
        'is-open': isOpen,
        'is-pill': variant === 'pill',
      },
    ]"
    :style="maxWidth ? { maxWidth } : undefined"
    :disabled="disabled"
    :aria-label="ariaLabel"
    :aria-expanded="isOpen"
    aria-haspopup="listbox"
    @click="toggleMenu"
    @keydown="handleKeydown"
  >
    <span class="ai-select-trigger__label">{{ displayText }}</span>
    <AiIcon
      name="chevron-down"
      :size="size === 'sm' ? 12 : 13"
      class="ai-select-trigger__arrow"
    />
  </button>

  <Teleport to="body">
    <Transition :name="isFlippedTop ? 'ai-select-pop-top' : 'ai-select-pop'">
      <div
        v-if="isOpen"
        ref="menuRef"
        class="aigen-ai-scope ai-select-menu"
        :class="{ dark: isDarkScope, 'is-top': isFlippedTop }"
        :style="menuStyle"
        role="listbox"
        :aria-label="ariaLabel"
      >
        <div v-if="options.length === 0" class="ai-select-empty">
          暂无可选项
        </div>
        <button
          v-for="(option, idx) in options"
          :key="option.value"
          type="button"
          role="option"
          class="ai-select-option"
          :class="{
            'is-active': idx === activeIndex,
            'is-selected': !actionMode && option.value === modelValue,
            'is-disabled': option.disabled,
          }"
          :aria-selected="!actionMode && option.value === modelValue"
          :disabled="option.disabled"
          @mouseenter="activeIndex = idx"
          @click="selectOption(option)"
        >
          <span class="ai-select-option__body">
            <span class="ai-select-option__label">{{ option.label }}</span>
            <span v-if="option.description" class="ai-select-option__desc">
              {{ option.description }}
            </span>
          </span>
          <AiIcon
            v-if="!actionMode && option.value === modelValue"
            name="check"
            :size="13"
            class="ai-select-option__check"
          />
        </button>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ai-select-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
  border: 1px solid var(--ai-border);
  background-color: var(--ai-surface);
  color: var(--ai-text);
  font-family: var(--ai-font-sans);
  cursor: pointer;
  box-sizing: border-box;
  transition:
    border-color 0.16s var(--ai-ease),
    background-color 0.16s var(--ai-ease),
    color 0.16s var(--ai-ease),
    box-shadow 0.16s var(--ai-ease);
}

.ai-select-trigger.is-md {
  width: 100%;
  height: 32px;
  padding: 0 9px;
  border-radius: var(--ai-radius-sm);
  font-size: 12px;
  font-weight: 400;
}

.ai-select-trigger.is-sm {
  height: 24px;
  padding: 0 6px 0 8px;
  border-radius: var(--ai-radius-xs);
  background-color: var(--ai-surface-chrome);
  color: var(--ai-text-secondary);
  font-size: 11px;
  font-weight: 500;
}

.ai-select-trigger.is-pill {
  height: 28px;
  padding: 0 7px 0 9px;
  gap: 3px;
  border-color: transparent;
  border-radius: 999px;
  background-color: transparent;
  color: var(--ai-text-secondary);
  font-size: 12px;
  font-weight: 500;
}

.ai-select-trigger.is-pill:hover:not(:disabled) {
  border-color: transparent;
  background-color: var(--ai-surface-hover);
  color: var(--ai-text);
}

.ai-select-trigger.is-pill.is-open {
  border-color: transparent;
  background-color: var(--ai-surface-hover);
  color: var(--ai-text);
  box-shadow: none;
}

.ai-select-trigger.is-action {
  flex-shrink: 0;
  width: auto;
  color: var(--ai-text-secondary);
  font-weight: 500;
}

.ai-select-trigger:hover:not(:disabled) {
  border-color: var(--ai-border-strong);
  background-color: var(--ai-surface-hover);
  color: var(--ai-text);
}

.ai-select-trigger.is-open {
  border-color: var(--ai-primary);
  box-shadow: 0 0 0 2px color-mix(in oklch, var(--ai-primary) 16%, transparent);
}

.ai-select-trigger:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.ai-select-trigger__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
}

.ai-select-trigger__arrow {
  flex-shrink: 0;
  color: var(--ai-text-muted);
  transition:
    transform 0.18s var(--ai-ease),
    color 0.16s var(--ai-ease);
}

.ai-select-trigger.is-open .ai-select-trigger__arrow {
  transform: rotate(180deg);
  color: var(--ai-primary);
}
</style>

<style>
.ai-select-menu {
  position: fixed;
  z-index: 2200;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px;
  overflow-y: auto;
  box-sizing: border-box;
  border: 1px solid var(--ai-border-strong);
  border-radius: var(--ai-radius-md);
  background-color: var(--ai-surface-popover, var(--ai-surface));
  color: var(--ai-text);
  box-shadow: var(--ai-shadow-popover);
  transform-origin: top center;
}

.ai-select-menu.is-top {
  transform-origin: bottom center;
}

.ai-select-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: var(--ai-radius-xs);
  background: transparent;
  color: var(--ai-text);
  font-family: var(--ai-font-sans);
  font-size: 12px;
  line-height: 1.35;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 0.12s var(--ai-ease),
    color 0.12s var(--ai-ease);
}

.ai-select-option.is-active {
  background-color: var(--ai-surface-hover);
}

.ai-select-option.is-selected {
  background-color: var(--ai-primary-soft);
  color: var(--ai-primary);
  font-weight: 500;
}

.ai-select-option.is-selected.is-active {
  background-color: color-mix(in oklch, var(--ai-primary) 16%, transparent);
}

.ai-select-option.is-disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ai-select-option__body {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.ai-select-option__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-select-option__desc {
  font-size: 10.5px;
  font-weight: 400;
  color: var(--ai-text-muted);
  white-space: normal;
}

.ai-select-option__check {
  flex-shrink: 0;
  color: var(--ai-primary);
}

.ai-select-empty {
  padding: 10px 8px;
  text-align: center;
  font-size: 11.5px;
  color: var(--ai-text-muted);
}

.ai-select-pop-enter-active,
.ai-select-pop-top-enter-active {
  transition:
    opacity 0.16s var(--ai-ease),
    transform 0.16s var(--ai-ease);
}

.ai-select-pop-leave-active,
.ai-select-pop-top-leave-active {
  transition:
    opacity 0.12s var(--ai-ease),
    transform 0.12s var(--ai-ease);
}

.ai-select-pop-enter-from,
.ai-select-pop-leave-to {
  opacity: 0;
  transform: translateY(-5px) scale(0.98);
}

.ai-select-pop-top-enter-from,
.ai-select-pop-top-leave-to {
  opacity: 0;
  transform: translateY(5px) scale(0.98);
}
</style>
