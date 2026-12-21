<script lang="ts" setup>
import AiIcon from './AiIcon.vue';

defineOptions({ name: 'AiSubViewHeader' });

defineProps<{
  count?: number;
  title: string;
}>();

const emit = defineEmits<{
  (e: 'back'): void;
}>();
</script>

<template>
  <header class="ai-subview-header">
    <div class="ai-subview-header__left">
      <button
        type="button"
        class="ai-icon-btn"
        title="返回对话 (Esc)"
        aria-label="返回对话"
        @click="emit('back')"
      >
        <AiIcon name="chevron-left" :size="15" />
      </button>
      <span class="ai-subview-header__title">{{ title }}</span>
      <span v-if="count !== undefined" class="ai-subview-header__count">
        {{ count }}
      </span>
    </div>
    <div class="ai-subview-header__actions">
      <slot name="actions"></slot>
    </div>
  </header>
</template>

<style scoped>
.ai-subview-header {
  height: 40px;
  padding: 0 10px 0 8px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid var(--ai-border);
  background: var(--ai-surface-chrome);
}

.ai-subview-header__left {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.ai-subview-header__title {
  font-size: 13px;
  font-weight: 600;
  color: var(--ai-text);
  white-space: nowrap;
}

.ai-subview-header__count {
  font-size: 11px;
  font-weight: 500;
  padding: 0 6px;
  line-height: 18px;
  border-radius: 999px;
  background: var(--ai-surface-subtle);
  color: var(--ai-text-muted);
  font-variant-numeric: tabular-nums;
}

.ai-subview-header__actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.ai-icon-btn {
  width: 26px;
  height: 26px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: var(--ai-radius-xs);
  background: transparent;
  color: var(--ai-text-secondary);
  cursor: pointer;
  transition:
    background-color 0.14s var(--ai-ease),
    color 0.14s var(--ai-ease);
}

.ai-icon-btn:hover {
  background: var(--ai-surface-hover);
  color: var(--ai-text);
}
</style>
