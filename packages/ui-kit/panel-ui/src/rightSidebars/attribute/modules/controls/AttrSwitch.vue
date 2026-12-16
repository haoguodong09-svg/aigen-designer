<script lang="ts" setup>
import { computed } from 'vue';

const props = withDefaults(
  defineProps<{
    activeValue?: boolean | number | string;
    checkedValue?: boolean | number | string;
    disabled?: boolean;
    inactiveValue?: boolean | number | string;
    modelValue?: unknown;
    readonly?: boolean;
    unCheckedValue?: boolean | number | string;
  }>(),
  {
    activeValue: undefined,
    checkedValue: undefined,
    disabled: false,
    inactiveValue: undefined,
    modelValue: undefined,
    readonly: false,
    unCheckedValue: undefined,
  },
);

const emit = defineEmits<{
  (e: 'change', value: unknown): void;
  (e: 'update:modelValue', value: unknown): void;
}>();

const resolvedCheckedValue = computed(() => {
  if (props.checkedValue !== undefined) return props.checkedValue;
  if (props.activeValue !== undefined) return props.activeValue;
  return true;
});

const resolvedUnCheckedValue = computed(() => {
  if (props.unCheckedValue !== undefined) return props.unCheckedValue;
  if (props.inactiveValue !== undefined) return props.inactiveValue;
  return false;
});

const isChecked = computed(
  () => props.modelValue === resolvedCheckedValue.value,
);

function handleToggle() {
  if (props.disabled || props.readonly) {
    return;
  }
  const next = isChecked.value
    ? resolvedUnCheckedValue.value
    : resolvedCheckedValue.value;
  emit('update:modelValue', next);
  emit('change', next);
}
</script>

<template>
  <button
    type="button"
    role="switch"
    class="aigen-attr-ctrl-switch"
    :class="{ 'is-checked': isChecked, 'is-disabled': disabled }"
    :aria-checked="isChecked"
    :disabled="disabled"
    @click="handleToggle"
  >
    <span class="aigen-attr-ctrl-switch__thumb"></span>
  </button>
</template>

<style scoped>
.aigen-attr-ctrl-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 32px;
  min-width: 32px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: var(--aigen-muted-foreground, rgba(148, 163, 184, 0.45));
  cursor: pointer;
  outline: none;
  vertical-align: middle;
  transition: background-color 0.16s ease;
}

.aigen-attr-ctrl-switch.is-checked {
  background: var(--aigen-primary, #1677ff);
}

.aigen-attr-ctrl-switch.is-disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.aigen-attr-ctrl-switch__thumb {
  position: absolute;
  left: 2px;
  top: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
  transition: transform 0.16s ease;
}

.aigen-attr-ctrl-switch.is-checked .aigen-attr-ctrl-switch__thumb {
  transform: translateX(14px);
}
</style>
