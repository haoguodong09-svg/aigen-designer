<script lang="ts" setup>
import { useTheme } from '@aigen-designer/hooks';

import { useCodegenModalState } from './runtime';

import './styles/codegen-tokens.css';

defineOptions({ name: 'AigenCodegenHeaderTrigger' });

const modalState = useCodegenModalState();
const { isDark } = useTheme();

function handleClick() {
  modalState.open();
}
</script>

<template>
  <button
    type="button"
    class="aigen-cg-scope aigen-codegen-trigger"
    :class="{ 'is-active': modalState.isOpen.value, 'is-dark': isDark }"
    title="源码直出（导出 Vue 3 SFC / Vite 工程）"
    aria-label="源码直出"
    :aria-expanded="modalState.isOpen.value"
    @click="handleClick"
  >
    <svg
      class="aigen-codegen-trigger__icon"
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      stroke-width="1.85"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <polyline points="16 18 22 12 16 6" />
      <polyline points="8 6 2 12 8 18" />
    </svg>
    <span>出码</span>
  </button>
</template>

<style scoped>
.aigen-codegen-trigger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 10px;
  margin-right: 8px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  color: var(--cg-text-secondary);
  background: var(--cg-surface);
  border: 1px solid var(--cg-border);
  border-radius: var(--cg-radius-sm);
  cursor: pointer;
  transition:
    background-color 0.16s var(--cg-ease),
    border-color 0.16s var(--cg-ease),
    color 0.16s var(--cg-ease);
}

.aigen-codegen-trigger:hover {
  color: var(--cg-primary);
  border-color: var(--cg-primary-border);
  background: var(--cg-primary-soft);
}

.aigen-codegen-trigger.is-active {
  color: var(--cg-primary-fg);
  background: var(--cg-primary);
  border-color: var(--cg-primary);
}

.aigen-codegen-trigger__icon {
  flex-shrink: 0;
}
</style>
