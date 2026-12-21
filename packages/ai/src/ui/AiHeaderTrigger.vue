<script lang="ts" setup>
import { computed } from 'vue';

import { getAiRuntime } from '../runtime';
import AiIcon from './components/AiIcon.vue';

defineOptions({ name: 'AigenAiHeaderTrigger' });

const isOpen = computed(() => Boolean(getAiRuntime()?.isOpen.value));

function handleToggle() {
  getAiRuntime()?.toggleDrawer();
}
</script>

<template>
  <button
    type="button"
    class="aigen-ai-scope aigen-ai-trigger"
    :class="{ 'is-active': isOpen }"
    title="打开 / 收起 AI 助手"
    aria-label="打开或收起 AI 助手"
    :aria-expanded="isOpen"
    @click="handleToggle"
  >
    <AiIcon name="sparkles" :size="14" />
    <span>AI 助手</span>
  </button>
</template>

<style scoped>
.aigen-ai-trigger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 10px;
  margin-right: 8px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  color: var(--ai-primary);
  background: var(--ai-primary-soft);
  border: 1px solid var(--ai-primary-border);
  border-radius: var(--ai-radius-sm);
  cursor: pointer;
  transition:
    background-color 0.16s var(--ai-ease),
    border-color 0.16s var(--ai-ease),
    color 0.16s var(--ai-ease);
}

.aigen-ai-trigger:hover {
  background: color-mix(in oklch, var(--ai-primary) 16%, transparent);
  border-color: color-mix(in oklch, var(--ai-primary) 42%, transparent);
}

.aigen-ai-trigger.is-active {
  color: var(--ai-primary-fg);
  background: var(--ai-primary);
  border-color: var(--ai-primary);
}
</style>
