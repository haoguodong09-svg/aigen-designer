<script lang="ts" setup>
import { computed } from 'vue';

const props = withDefaults(
  defineProps<{
    disabled?: boolean;
    max?: number;
    min?: number;
    modelValue?: null | number | string;
    placeholder?: string;
    readonly?: boolean;
    step?: number | string;
  }>(),
  {
    disabled: false,
    max: undefined,
    min: undefined,
    modelValue: undefined,
    placeholder: '请输入',
    readonly: false,
    step: undefined,
  },
);

const emit = defineEmits<{
  (e: 'change', value: number | undefined): void;
  (e: 'update:modelValue', value: number | undefined): void;
}>();

const displayValue = computed(() =>
  props.modelValue === undefined || props.modelValue === null
    ? ''
    : String(props.modelValue),
);

function parseValue(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return undefined;
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    return undefined;
  }
  return num;
}

function clampValue(val: number | undefined): number | undefined {
  if (val === undefined) {
    return undefined;
  }
  let next = val;
  if (typeof props.min === 'number' && next < props.min) {
    next = props.min;
  }
  if (typeof props.max === 'number' && next > props.max) {
    next = props.max;
  }
  return next;
}

function handleInput(event: Event) {
  const raw = (event.target as HTMLInputElement).value;
  if (raw.trim() === '') {
    emit('update:modelValue', undefined);
    return;
  }
  const parsed = parseValue(raw);
  if (parsed !== undefined) {
    emit('update:modelValue', parsed);
  }
}

function handleChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const clamped = clampValue(parseValue(input.value));
  input.value = clamped === undefined ? '' : String(clamped);
  if (clamped !== props.modelValue) {
    emit('update:modelValue', clamped);
  }
  emit('change', clamped);
}
</script>

<template>
  <div class="aigen-attr-ctrl-number" :class="{ 'is-disabled': disabled }">
    <input
      type="number"
      class="aigen-attr-ctrl-number__inner"
      :value="displayValue"
      :placeholder="placeholder"
      :disabled="disabled"
      :readonly="readonly"
      :min="min"
      :max="max"
      :step="step"
      @input="handleInput"
      @change="handleChange"
    />
  </div>
</template>

<style scoped>
.aigen-attr-ctrl-number {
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

.aigen-attr-ctrl-number:hover:not(.is-disabled),
.aigen-attr-ctrl-number:focus-within:not(.is-disabled) {
  border-color: var(--aigen-primary, #1677ff);
}

.aigen-attr-ctrl-number.is-disabled {
  background: var(--aigen-secondary, rgba(0, 0, 0, 0.03));
  cursor: not-allowed;
}

.aigen-attr-ctrl-number__inner {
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

.aigen-attr-ctrl-number__inner::placeholder {
  color: var(--aigen-muted-foreground, #94a3b8);
}

.aigen-attr-ctrl-number__inner:disabled {
  color: var(--aigen-muted-foreground, #94a3b8);
  cursor: not-allowed;
}
</style>
