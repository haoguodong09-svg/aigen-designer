<script lang="ts" setup>
import { AigenIcon } from '@aigen-designer/base-ui';
import { useTheme } from '@aigen-designer/hooks';
import { pluginManager } from '@aigen-designer/manager';

import { prewarmPrettierWorker } from '../plugins/prettierWorkerBridge';
import { useCodegenModalState } from './runtime';

import './styles/codegen-tokens.css';

defineOptions({ name: 'AigenCodegenHeaderTrigger' });

const modalState = useCodegenModalState();
const { isDark } = useTheme();

function handlePrewarm() {
  prewarmPrettierWorker();
  if (!pluginManager.component.getResolved('monacoEditor')) {
    void pluginManager.component.preload('monacoEditor');
  }
}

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
    @pointerenter="handlePrewarm"
    @focus="handlePrewarm"
    @click="handleClick"
  >
    <AigenIcon
      name="icon--aigen--code"
      class="aigen-codegen-trigger__icon"
      aria-hidden="true"
    />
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
  font-size: 14px;
}
</style>
