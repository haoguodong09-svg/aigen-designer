<script lang="ts" setup>
import { computed } from 'vue';

const props = withDefaults(
  defineProps<{
    allowClear?: boolean;
    clearable?: boolean;
    disabled?: boolean;
    maxlength?: number;
    modelValue?: null | number | string;
    placeholder?: string;
    readonly?: boolean;
  }>(),
  {
    allowClear: false,
    clearable: false,
    disabled: false,
    maxlength: undefined,
    modelValue: undefined,
    placeholder: '请输入',
    readonly: false,
  },
);

const emit = defineEmits<{
  (e: 'change', value: string): void;
  (e: 'update:modelValue', value: string): void;
}>();

const displayValue = computed(() =>
  props.modelValue === undefined || props.modelValue === null
    ? ''
    : String(props.modelValue),
);

const showClear = computed(
  () =>
    (props.allowClear || props.clearable) &&
    !props.disabled &&
    !props.readonly &&
    displayValue.value.length > 0,
);

function handleInput(event: Event) {
  const value = (event.target as HTMLInputElement).value;
  emit('update:modelValue', value);
}

function handleChange(event: Event) {
  const value = (event.target as HTMLInputElement).value;
  emit('change', value);
}

function handleClear() {
  emit('update:modelValue', '');
  emit('change', '');
}
</script>

<template>
  <div
    class="aigen-attr-ctrl-input"
    :class="{ 'is-disabled': disabled, 'has-clear': showClear }"
  >
    <input
      type="text"
      class="aigen-attr-ctrl-input__inner"
      :value="displayValue"
      :placeholder="placeholder"
      :disabled="disabled"
      :readonly="readonly"
      :maxlength="maxlength"
      @input="handleInput"
      @change="handleChange"
    />
    <button
      v-if="showClear"
      type="button"
      class="aigen-attr-ctrl-clear"
      title="清空"
      aria-label="清空"
      @mousedown.prevent
      @click="handleClear"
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
    </button>
  </div>
</template>

<style scoped>
.aigen-attr-ctrl-input {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  height: 26px;
  border: 1px solid var(--aigen-border, #e5e7eb);
  border-radius: 4px;
  background: var(--aigen-designer-background, var(--aigen-background, #fff));
  box-sizing: border-box;
  transition: border-color 0.15s ease;
}

.aigen-attr-ctrl-input:hover:not(.is-disabled),
.aigen-attr-ctrl-input:focus-within:not(.is-disabled) {
  border-color: var(--aigen-primary, #1677ff);
}

.aigen-attr-ctrl-input.is-disabled {
  background: var(--aigen-secondary, rgba(0, 0, 0, 0.03));
  cursor: not-allowed;
}

.aigen-attr-ctrl-input__inner {
  flex: 1;
  width: 100%;
  min-width: 0;
  height: 100%;
  padding: 0 8px;
  border: 0;
  outline: none;
  background: transparent;
  font-size: 12px;
  color: var(--aigen-text-main, #1f2937);
}

.aigen-attr-ctrl-input.has-clear .aigen-attr-ctrl-input__inner {
  padding-right: 2px;
}

.aigen-attr-ctrl-input__inner::placeholder {
  color: var(--aigen-muted-foreground, #94a3b8);
}

.aigen-attr-ctrl-input__inner:disabled {
  color: var(--aigen-muted-foreground, #94a3b8);
  cursor: not-allowed;
}

.aigen-attr-ctrl-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  margin-right: 2px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--aigen-muted-foreground, #94a3b8);
  cursor: pointer;
}

.aigen-attr-ctrl-clear:hover {
  color: var(--aigen-text-main, #1f2937);
}
</style>
