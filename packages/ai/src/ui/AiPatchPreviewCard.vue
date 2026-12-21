<script lang="ts" setup>
import type { AiSchemaPatchProposal } from '@aigen-designer/types';

import { ref } from 'vue';

import AiIcon from './components/AiIcon.vue';

defineProps<{
  proposal: AiSchemaPatchProposal;
}>();

const emit = defineEmits<{
  (e: 'apply'): void;
  (e: 'preview'): void;
  (e: 'reject'): void;
}>();

const expanded = ref(false);
</script>

<template>
  <div class="ai-patch">
    <div class="ai-patch__head">
      <div class="ai-patch__title-wrap">
        <AiIcon name="file-json" :size="14" class="ai-patch__icon" />
        <span class="ai-patch__title">页面变更提案</span>
      </div>
      <span class="ai-patch__status" :class="`is-${proposal.status}`">
        {{
          proposal.status === 'applied'
            ? '已应用'
            : proposal.status === 'rejected'
              ? '已取消'
              : proposal.status === 'previewing'
                ? '预览中'
                : '待确认'
        }}
      </span>
    </div>

    <div class="ai-patch__stats">
      <span class="stat-pill is-add">
        +{{ proposal.diffSummary.addedOps }} 新增
      </span>
      <span class="stat-pill is-mod">
        ~{{ proposal.diffSummary.replacedOps }} 修改
      </span>
      <span class="stat-pill is-del">
        -{{ proposal.diffSummary.removedOps }} 删除
      </span>
    </div>

    <div
      v-if="proposal.diffSummary.touchedPaths.length"
      class="ai-patch__paths"
    >
      <code v-for="p in proposal.diffSummary.touchedPaths.slice(0, 4)" :key="p">
        {{ p }}
      </code>
      <span
        v-if="proposal.diffSummary.touchedPaths.length > 4"
        class="ai-patch__more"
      >
        等 {{ proposal.diffSummary.touchedPaths.length }} 处
      </span>
    </div>

    <div v-if="proposal.warnings.length" class="ai-patch__warn">
      <AiIcon name="triangle-alert" :size="13" />
      <div>
        <div v-for="(w, idx) in proposal.warnings" :key="idx">{{ w }}</div>
      </div>
    </div>

    <button
      type="button"
      class="ai-patch__toggle"
      @click="expanded = !expanded"
    >
      <AiIcon :name="expanded ? 'chevron-down' : 'chevron-right'" :size="12" />
      <span>{{ expanded ? '收起 JSON Patch' : '查看 JSON Patch' }}</span>
    </button>

    <pre
      v-if="expanded"
      class="ai-patch__code"
      v-text="JSON.stringify(proposal.ops, null, 2)"
    ></pre>

    <div
      v-if="proposal.status === 'pending' || proposal.status === 'previewing'"
      class="ai-patch__actions"
    >
      <button type="button" class="btn-primary" @click="emit('apply')">
        <AiIcon name="check" :size="13" />
        <span>应用变更</span>
      </button>
      <button type="button" class="btn-ghost" @click="emit('preview')">
        <AiIcon name="eye" :size="13" />
        <span>预览画布</span>
      </button>
      <button type="button" class="btn-text-danger" @click="emit('reject')">
        取消
      </button>
    </div>
  </div>
</template>

<style scoped>
.ai-patch {
  margin-top: 8px;
  padding: 12px;
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-md);
  background: var(--ai-surface-chrome);
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ai-patch__head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.ai-patch__title-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
}

.ai-patch__icon {
  color: var(--ai-primary);
}

.ai-patch__title {
  font-weight: 600;
  color: var(--ai-text);
}

.ai-patch__status {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  background: var(--ai-surface-subtle);
  color: var(--ai-text-muted);
}

.ai-patch__status.is-applied {
  color: var(--ai-success);
  background: var(--ai-success-soft);
}

.ai-patch__status.is-previewing {
  color: var(--ai-primary);
  background: var(--ai-primary-soft);
}

.ai-patch__stats {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.stat-pill {
  padding: 1px 6px;
  border-radius: var(--ai-radius-xs);
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.stat-pill.is-add {
  color: var(--ai-success);
  background: var(--ai-success-soft);
}

.stat-pill.is-mod {
  color: var(--ai-warning);
  background: var(--ai-warning-soft);
}

.stat-pill.is-del {
  color: var(--ai-danger);
  background: var(--ai-danger-soft);
}

.ai-patch__paths {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: center;
}

.ai-patch__paths code {
  padding: 1px 5px;
  border-radius: var(--ai-radius-xs);
  background: var(--ai-surface);
  border: 1px solid var(--ai-border);
  font-family: var(--ai-font-mono);
  font-size: 10.5px;
  color: var(--ai-text-secondary);
}

.ai-patch__more {
  font-size: 11px;
  color: var(--ai-text-muted);
}

.ai-patch__warn {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 6px 8px;
  border-radius: var(--ai-radius-sm);
  background: var(--ai-warning-soft);
  color: var(--ai-warning);
  font-size: 11.5px;
}

.ai-patch__toggle {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ai-text-muted);
  font-size: 11.5px;
  cursor: pointer;
}

.ai-patch__toggle:hover {
  color: var(--ai-text);
}

.ai-patch__code {
  max-height: 180px;
  overflow: auto;
  margin: 0;
  padding: 8px 10px;
  border-radius: var(--ai-radius-sm);
  border: 1px solid var(--ai-border);
  background: var(--ai-surface);
  font-family: var(--ai-font-mono);
  font-size: 11px;
  line-height: 1.48;
}

.ai-patch__actions {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-top: 2px;
}

.btn-primary,
.btn-ghost,
.btn-text-danger {
  height: 28px;
  padding: 0 10px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border-radius: var(--ai-radius-sm);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.14s var(--ai-ease);
}

.btn-primary {
  border: 1px solid var(--ai-primary);
  background: var(--ai-primary);
  color: var(--ai-primary-fg);
}

.btn-ghost {
  border: 1px solid var(--ai-border);
  background: var(--ai-surface);
  color: var(--ai-text);
}

.btn-ghost:hover {
  background: var(--ai-surface-hover);
}

.btn-text-danger {
  margin-left: auto;
  border: 0;
  background: transparent;
  color: var(--ai-text-muted);
}

.btn-text-danger:hover {
  color: var(--ai-danger);
  background: var(--ai-danger-soft);
}
</style>
