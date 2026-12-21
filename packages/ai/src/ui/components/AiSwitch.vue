<script lang="ts" setup>
defineOptions({ name: 'AiSwitch' });

const props = withDefaults(
  defineProps<{
    ariaLabel?: string;
    disabled?: boolean;
    modelValue: boolean;
  }>(),
  {
    ariaLabel: '切换开关',
    disabled: false,
  },
);

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
}>();

function toggle() {
  if (props.disabled) return;
  emit('update:modelValue', !props.modelValue);
}
</script>

<template>
  <button
    type="button"
    role="switch"
    class="ai-switch"
    :class="{ 'is-checked': modelValue, 'is-disabled': disabled }"
    :aria-checked="modelValue"
    :aria-label="ariaLabel"
    :disabled="disabled"
    @click.stop="toggle"
  >
    <span class="ai-switch__thumb"></span>
  </button>
</template>

<style scoped>
.ai-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 30px;
  height: 17px;
  padding: 2px;
  flex-shrink: 0;
  border: 1px solid var(--ai-border-strong);
  border-radius: 999px;
  background: var(--ai-surface-subtle);
  cursor: pointer;
  transition:
    background-color 0.16s var(--ai-ease),
    border-color 0.16s var(--ai-ease);
}

.ai-switch.is-checked {
  background: var(--ai-primary);
  border-color: var(--ai-primary);
}

.ai-switch.is-disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ai-switch__thumb {
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 2px rgb(0 0 0 / 0.18);
  transform: translateX(0);
  transition: transform 0.16s var(--ai-ease);
}

.ai-switch.is-checked .ai-switch__thumb {
  transform: translateX(13px);
}
</style>
