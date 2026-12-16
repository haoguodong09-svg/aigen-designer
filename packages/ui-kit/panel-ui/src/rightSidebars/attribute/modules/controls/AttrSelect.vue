<script lang="ts" setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';

export type AttrSelectOptionValue = boolean | number | string;

export interface AttrSelectOptionItem {
  disabled?: boolean;
  label?: string;
  name?: string;
  title?: string;
  value: AttrSelectOptionValue;
}

type RawOption = AttrSelectOptionItem | AttrSelectOptionValue;

interface NormalizedOption {
  disabled: boolean;
  label: string;
  value: AttrSelectOptionValue;
}

defineOptions({
  inheritAttrs: false,
});

const props = withDefaults(
  defineProps<{
    allowClear?: boolean;
    clearable?: boolean;
    disabled?: boolean;
    modelValue?: unknown;
    options?: RawOption[];
    placeholder?: string;
    readonly?: boolean;
  }>(),
  {
    allowClear: false,
    clearable: false,
    disabled: false,
    modelValue: undefined,
    options: () => [],
    placeholder: '请选择',
    readonly: false,
  },
);

const emit = defineEmits<{
  (e: 'change', value: unknown): void;
  (e: 'update:modelValue', value: unknown): void;
}>();

const triggerRef = ref<HTMLElement | null>(null);
const open = ref(false);
const menuRect = ref({ left: 0, minWidth: 110, top: 0 });

const normalizedOptions = computed<NormalizedOption[]>(() =>
  (props.options ?? []).map((opt) => {
    if (opt && typeof opt === 'object') {
      const value = opt.value;
      const label = opt.label ?? opt.title ?? opt.name ?? String(value ?? '');
      return {
        disabled: Boolean(opt.disabled),
        label: String(label),
        value,
      };
    }
    return {
      disabled: false,
      label: String(opt),
      value: opt,
    };
  }),
);

const selectedOption = computed(() =>
  normalizedOptions.value.find((o) => o.value === props.modelValue),
);

const hasSelection = computed(
  () =>
    selectedOption.value !== undefined ||
    (props.modelValue !== undefined &&
      props.modelValue !== null &&
      props.modelValue !== ''),
);

const displayLabel = computed(() => {
  if (selectedOption.value) {
    return selectedOption.value.label;
  }
  if (hasSelection.value) {
    return String(props.modelValue);
  }
  return props.placeholder;
});

const showClear = computed(
  () =>
    (props.allowClear || props.clearable) &&
    !props.disabled &&
    !props.readonly &&
    hasSelection.value,
);

function toggleOpen() {
  if (props.disabled || props.readonly) {
    return;
  }
  if (open.value) {
    open.value = false;
    return;
  }
  const rect = triggerRef.value?.getBoundingClientRect();
  if (rect) {
    const estHeight = Math.min(220, normalizedOptions.value.length * 26 + 12);
    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow < estHeight + 12 && rect.top > estHeight + 12
        ? rect.top - estHeight - 4
        : rect.bottom + 4;
    const minWidth = Math.max(110, rect.width);
    const left = Math.max(
      8,
      Math.min(window.innerWidth - minWidth - 8, rect.left),
    );
    menuRect.value = { left, minWidth, top };
  }
  open.value = true;
}

function selectValue(opt: NormalizedOption) {
  if (opt.disabled) {
    return;
  }
  emit('update:modelValue', opt.value);
  emit('change', opt.value);
  open.value = false;
}

function handleClear() {
  emit('update:modelValue', undefined);
  emit('change', undefined);
  open.value = false;
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && open.value) {
    open.value = false;
  }
}

watch(open, (isOpen) => {
  if (isOpen) window.addEventListener('keydown', onKeydown);
  else window.removeEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <button
    ref="triggerRef"
    type="button"
    class="aigen-attr-ctrl-select"
    :class="{
      'is-disabled': disabled,
      'is-open': open,
      'is-placeholder': !selectedOption && !hasSelection,
    }"
    :disabled="disabled"
    :title="displayLabel"
    @click.stop="toggleOpen"
  >
    <span class="aigen-attr-ctrl-select__label">{{ displayLabel }}</span>
    <span
      v-if="showClear"
      role="button"
      tabindex="-1"
      class="aigen-attr-ctrl-select__clear"
      title="清空"
      aria-label="清空"
      @mousedown.stop.prevent
      @click.stop="handleClear"
    >
      <svg
        viewBox="0 0 12 12"
        width="10"
        height="10"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        aria-hidden="true"
      >
        <path d="M3 3L9 9M9 3L3 9" />
      </svg>
    </span>
    <svg
      viewBox="0 0 12 12"
      width="10"
      height="10"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="aigen-attr-ctrl-select__arrow"
      aria-hidden="true"
    >
      <path d="M3 4.5L6 7.5L9 4.5" />
    </svg>
  </button>

  <Teleport to="body">
    <div v-if="open" class="aigen-ss-mask" @click="open = false"></div>
    <div
      v-if="open"
      class="aigen-ss-menu"
      :style="{
        left: `${menuRect.left}px`,
        minWidth: `${menuRect.minWidth}px`,
        top: `${menuRect.top}px`,
      }"
      @click.stop
    >
      <div v-if="normalizedOptions.length === 0" class="aigen-ss-empty">
        暂无选项
      </div>
      <button
        v-for="opt in normalizedOptions"
        :key="String(opt.value)"
        type="button"
        class="aigen-ss-item"
        :class="{
          'is-active': opt.value === modelValue,
          'is-disabled': opt.disabled,
        }"
        :disabled="opt.disabled"
        @click="selectValue(opt)"
      >
        <span class="aigen-ss-item__text">{{ opt.label }}</span>
        <svg
          v-if="opt.value === modelValue"
          viewBox="0 0 12 12"
          width="11"
          height="11"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="aigen-ss-item__check"
          aria-hidden="true"
        >
          <path d="M2.5 6.2L5 8.7L9.5 3.5" />
        </svg>
      </button>
    </div>
  </Teleport>
</template>

<style scoped>
.aigen-attr-ctrl-select {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  width: 100%;
  min-width: 0;
  height: 26px;
  margin: 0;
  padding: 0 8px;
  border: 1px solid var(--aigen-border, #e5e7eb);
  border-radius: 4px;
  background: var(--aigen-designer-background, var(--aigen-background, #fff));
  color: var(--aigen-text-main, #1f2937);
  font-size: 12px;
  outline: none;
  cursor: pointer;
  box-sizing: border-box;
  transition: border-color 0.15s ease;
}

.aigen-attr-ctrl-select:hover:not(.is-disabled),
.aigen-attr-ctrl-select.is-open:not(.is-disabled) {
  border-color: var(--aigen-primary, #1677ff);
}

.aigen-attr-ctrl-select.is-disabled {
  background: var(--aigen-secondary, rgba(0, 0, 0, 0.03));
  color: var(--aigen-muted-foreground, #94a3b8);
  cursor: not-allowed;
}

.aigen-attr-ctrl-select.is-placeholder .aigen-attr-ctrl-select__label {
  color: var(--aigen-muted-foreground, #94a3b8);
}

.aigen-attr-ctrl-select__label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
  line-height: 24px;
}

.aigen-attr-ctrl-select__clear,
.aigen-attr-ctrl-select__arrow {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--aigen-muted-foreground, #94a3b8);
}

.aigen-attr-ctrl-select__clear {
  width: 16px;
  height: 16px;
}

.aigen-attr-ctrl-select__clear:hover {
  color: var(--aigen-text-main, #1f2937);
}
</style>

<style lang="less">
.aigen-ss-mask {
  position: fixed;
  inset: 0;
  z-index: 2199;
}

.aigen-ss-menu {
  position: fixed;
  z-index: 2200;
  max-height: 220px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 4px;
  border: 1px solid var(--aigen-border, #e5e7eb);
  border-radius: var(--aigen-radius, 6px);
  background: var(--aigen-designer-background, #ffffff);
  box-shadow:
    0 4px 16px oklch(0 0 0 / 8%),
    0 1px 3px oklch(0 0 0 / 6%);
  display: flex;
  flex-direction: column;
  gap: 1px;
  animation: aigen-ss-menu-in 0.15s ease-out;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in oklch, var(--aigen-foreground), transparent 82%)
    transparent;
}

@keyframes aigen-ss-menu-in {
  from {
    opacity: 0;
    transform: translateY(-2px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.aigen-ss-item {
  width: 100%;
  min-height: 26px;
  padding: 2px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--aigen-text-main, #374151);
  font-size: 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  text-align: left;
  cursor: pointer;

  &:hover {
    background: var(--aigen-muted, #f3f4f6);
  }

  &.is-active {
    background: var(--aigen-primary-faded, #eff6ff);
    color: var(--aigen-primary, #1677ff);
    font-weight: 600;
  }

  &.is-disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  &__text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__check {
    flex-shrink: 0;
    display: block;
  }
}

.aigen-ss-empty {
  padding: 6px 8px;
  font-size: 12px;
  color: var(--aigen-muted-foreground, #94a3b8);
  text-align: center;
}
</style>
