<script lang="ts" setup>
import type { AiRuntimeController } from '../runtime';

import { computed, ref } from 'vue';

import AiIcon from './components/AiIcon.vue';
import AiSubViewHeader from './components/AiSubViewHeader.vue';

const props = defineProps<{
  runtime: AiRuntimeController;
}>();

const emit = defineEmits<{ (e: 'close'): void }>();
const tab = ref<'audit' | 'trace'>('trace');
const exported = ref(false);

const totalTokens = computed(() =>
  props.runtime.traces.value.reduce((sum, t) => sum + t.usage.totalTokens, 0),
);

function formatUsageSummary(usage: {
  cachedTokens?: number;
  completionTokens: number;
  promptTokens: number;
  totalTokens: number;
}): string {
  const cachedPart = usage.cachedTokens ? ` / 缓存 ${usage.cachedTokens}` : '';
  return `Token ${usage.totalTokens}（输入 ${usage.promptTokens} / 输出 ${usage.completionTokens}${cachedPart}）`;
}

function exportJson() {
  const payload = JSON.stringify(
    {
      audits: props.runtime.audits.value,
      exportedAt: new Date().toISOString(),
      traces: props.runtime.traces.value,
    },
    null,
    2,
  );
  const blob = new Blob([payload], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `aigen-ai-trace-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  exported.value = true;
  window.setTimeout(() => {
    exported.value = false;
  }, 1600);
}
</script>

<template>
  <div class="ai-subview">
    <AiSubViewHeader title="运行记录与审计" @back="emit('close')">
      <template #actions>
        <button
          type="button"
          class="ai-icon-btn"
          title="导出 JSON"
          aria-label="导出运行记录 JSON"
          @click="exportJson"
        >
          <AiIcon :name="exported ? 'check' : 'download'" :size="14" />
        </button>
        <button
          type="button"
          class="ai-icon-btn"
          title="清空记录"
          aria-label="清空运行记录"
          @click="runtime.clearAuditsAndTraces()"
        >
          <AiIcon name="trash-2" :size="14" />
        </button>
      </template>
    </AiSubViewHeader>

    <div class="ai-stats-row">
      <div class="ai-stat">
        <span class="ai-stat__label">运行次数</span>
        <strong>{{ runtime.traces.value.length }}</strong>
      </div>
      <div class="ai-stat">
        <span class="ai-stat__label">工具调用</span>
        <strong>{{ runtime.audits.value.length }}</strong>
      </div>
      <div class="ai-stat">
        <span class="ai-stat__label">累计 Token</span>
        <strong>{{ totalTokens }}</strong>
      </div>
    </div>

    <div class="ai-tabs" role="tablist">
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'trace'"
        :class="{ active: tab === 'trace' }"
        @click="tab = 'trace'"
      >
        运行 Trace
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'audit'"
        :class="{ active: tab === 'audit' }"
        @click="tab = 'audit'"
      >
        安全审计
      </button>
    </div>

    <div class="ai-subview__body">
      <template v-if="tab === 'trace'">
        <div v-if="runtime.traces.value.length === 0" class="ai-empty-mini">
          <AiIcon name="activity" :size="18" />
          <span>暂无运行记录</span>
        </div>
        <div v-for="t in runtime.traces.value" :key="t.id" class="trace-item">
          <div class="trace-item__top">
            <span class="status-pill" :class="`is-${t.status}`">
              {{ t.status }}
            </span>
            <strong>{{ t.model }}</strong>
            <span class="muted">
              {{ t.turnCount }} 轮 · {{ t.toolCallCount }} 工具
            </span>
          </div>
          <div class="trace-item__meta">
            {{ formatUsageSummary(t.usage) }}
            <span v-if="t.wallClockMs">
              · {{ (t.wallClockMs / 1000).toFixed(1) }}s
            </span>
            <span v-if="t.stopReason"> · {{ t.stopReason }}</span>
            <span v-if="t.recoveryNudges"> · 纠偏 {{ t.recoveryNudges }}</span>
            <span v-if="t.compactions"> · 压缩 {{ t.compactions }} 次</span>
          </div>
          <div v-if="t.error" class="trace-item__err">{{ t.error }}</div>
        </div>
      </template>

      <template v-else>
        <div v-if="runtime.audits.value.length === 0" class="ai-empty-mini">
          <AiIcon name="shield-check" :size="18" />
          <span>暂无工具审计记录</span>
        </div>
        <div v-for="a in runtime.audits.value" :key="a.id" class="trace-item">
          <div class="trace-item__top">
            <code class="trace-code">{{ a.toolName }}</code>
            <span class="status-pill" :class="`is-${a.status}`">
              {{ a.status }}
            </span>
            <span class="status-pill" :class="`is-risk-${a.riskLevel}`">
              {{ a.riskLevel }}
            </span>
            <span class="muted">{{ a.durationMs }}ms</span>
          </div>
          <div class="trace-item__meta trace-item__audit-meta">
            <span>mode: {{ a.mode }}</span>
            <span>approval: {{ a.approval }}</span>
            <span v-if="a.approvalWaitMs !== undefined">
              wait: {{ a.approvalWaitMs }}ms
            </span>
          </div>
          <div class="trace-item__meta">{{ a.argsSummary }}</div>
          <div v-if="a.error" class="trace-item__err">{{ a.error }}</div>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.ai-subview {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  background: var(--ai-surface);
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
}

.ai-icon-btn:hover {
  background: var(--ai-surface-hover);
  color: var(--ai-text);
}

.ai-stats-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 1px;
  background: var(--ai-border);
  border-bottom: 1px solid var(--ai-border);
}

.ai-stat {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 9px 12px;
  background: var(--ai-surface-chrome);
}

.ai-stat__label {
  font-size: 10.5px;
  color: var(--ai-text-muted);
}

.ai-stat strong {
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.ai-tabs {
  display: flex;
  padding: 0 12px;
  gap: 16px;
  border-bottom: 1px solid var(--ai-border);
  background: var(--ai-surface-chrome);
}

.ai-tabs button {
  position: relative;
  height: 34px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ai-text-muted);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.ai-tabs button.active {
  color: var(--ai-primary);
}

.ai-tabs button.active::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2px;
  background: var(--ai-primary);
}

.ai-subview__body {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ai-empty-mini {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 28px 0;
  color: var(--ai-text-muted);
  font-size: 12px;
}

.trace-item {
  border: 1px solid var(--ai-border);
  border-radius: var(--ai-radius-md);
  background: var(--ai-surface-chrome);
  padding: 9px 10px;
  font-size: 11.5px;
}

.trace-item__top {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.trace-code {
  font-family: var(--ai-font-mono);
  font-weight: 500;
}

.trace-item__meta {
  color: var(--ai-text-muted);
  margin-top: 4px;
  font-family: var(--ai-font-mono);
  font-size: 11px;
  word-break: break-all;
}

.trace-item__audit-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.trace-item__err {
  color: var(--ai-danger);
  margin-top: 4px;
}

.muted {
  margin-left: auto;
  color: var(--ai-text-muted);
  font-variant-numeric: tabular-nums;
}

.status-pill {
  padding: 0 6px;
  line-height: 17px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 500;
  background: var(--ai-surface-subtle);
  color: var(--ai-text-muted);
}

.status-pill.is-completed,
.status-pill.is-succeeded {
  color: var(--ai-success);
  background: var(--ai-success-soft);
}

.status-pill.is-failed,
.status-pill.is-denied,
.status-pill.is-timeout {
  color: var(--ai-danger);
  background: var(--ai-danger-soft);
}

.status-pill.is-paused,
.status-pill.is-risk-write {
  color: var(--ai-warning);
  background: var(--ai-warning-soft);
}

.status-pill.is-risk-destructive {
  color: var(--ai-danger);
  background: var(--ai-danger-soft);
}
</style>
